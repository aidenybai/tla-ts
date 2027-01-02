import ts from "@typescript/typescript6";
import { stripTypes } from "../spec/strip-types";
import { TlaTypeScriptError, TlaUnknownValueError } from "../../errors";
import { getPresent } from "../../get-present";
import { getValueSymbol } from "../../contracts/subject";
import type { FoundClass } from "./opened-values";
import { getBoundNames, getPassedParameters, hasModifier, skipCasts } from "../context";
import {
  getArithmetic,
  getRelation,
  isFormulaNumber,
  negate,
  type ArithmeticOperator,
  type Relation,
  scaleUp,
} from "./arithmetic";
import type { createGlobals } from "./builtins";
import { createDeclaredNames } from "./declared-names";
import { getKeyValue, isNumericKey, Pending, Thrown, type Heap } from "./heap";
import {
  closeAfter,
  delegate,
  isOwnMethod,
  iterate,
  Left,
  takeValues,
  type RunGenerator,
} from "./iteration";
import { getOutermostCast, isDeclared, isInHelper } from "./read-state";
import { isVar, listReached, type RunningCode } from "./skipped-code";
import { isInTarget } from "../same/top-level";
import {
  getAssigned,
  getAssignedField,
  type Assigned,
  type Held,
  type Program,
} from "./assigned-values";
import { getKey, isMemberAccess } from "./skipped-writes";
import type { Part, PartType, Range } from "./value-parts";
import { hasUseStrict } from "../spec/eval-code";
import { UNKNOWN_TEXT } from "./text-parts";
import {
  TextKey,
  createDataProperty,
  getIntegerTerm,
  getOrderedKeys,
  isPrimitive,
  isOpaque,
  isUnknown,
  JsObject,
  PrivateName,
  Quotient,
  Symbolic,
  type Binding,
  type ClassField,
  type Closure,
  type JsValue,
  type Key,
  type MemberKey,
  type PrivateMethod,
  type Property,
  type Stored,
  isFromCaller,
  isMaybeProxy,
  isMaybeObject,
} from "./values";

const Kind = ts.SyntaxKind;

const IMPORT_META: readonly string[] = ["dirname", "filename", "main", "resolve", "url"];

type Completion =
  | { kind: "return"; value: JsValue }
  | { kind: "break" | "continue"; label: string | undefined };

interface GeneratorRun {
  /** Gives the generator its prototype, which JavaScript reads after the parameters. */
  start: () => void;
  give: (value: JsValue) => void;
}

interface Frame {
  isStrict: boolean;
  receiver: JsValue;
  /** Whether a derived class's constructor has yet to call super. */
  /** Whether a constructor has its instance, with all fields, which super gives. */
  instance: "missing" | "filling" | "ready";
  callee: JsObject | undefined;
  newTarget: JsObject | undefined;
  /** The object that holds the method, from whose prototype super reads. */
  home: JsObject | undefined;
  /** The arguments of the call, or undefined outside a function. */
  args: readonly JsValue[] | undefined;
  generator: GeneratorRun | undefined;
  /** The arguments object, once the function reads it. */
  argumentList: JsObject | undefined;
  /** The parameters that the arguments object shares, or undefined where it shares none. */
  shared: readonly Binding[] | undefined;
}

export interface Scope {
  id: number;
  parent: Scope | undefined;
  frame: Frame;
  bindings: Map<string, Binding>;
  privateNames: ReadonlyMap<string, PrivateName> | undefined;
}

/** Proves a loop by its invariant, in the place of running its turns. */
export interface LoopRule {
  /** Claims the invariant, and forgets what the loop writes. */
  begin: (bindings: readonly Binding[]) => void;
  /** Claims the invariant after one turn, and ends the path. */
  finish: () => never;
}

type GetLoopRule = (node: ts.Node, getLocals: () => JsObject) => LoopRule | undefined;

type Assign = (value: JsValue) => void;

type AssignmentKind = "initialize" | "write";

type FunctionLike =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration
  | ts.AccessorDeclaration
  | ts.ConstructorDeclaration;

interface FunctionOptions {
  name: string;
  home: JsObject | undefined;
  isStrict?: boolean;
  usage?: Usage;
}

interface Usage {
  names: ReadonlySet<string>;
  hasThis: boolean;
  hasSuper: boolean;
  isCallRead: boolean;
}

interface Reference {
  value: JsValue;
  receiver: JsValue;
}

interface ClassParts {
  node: ts.ClassLikeDeclaration;
  methods: readonly PrivateMethod[];
  fields: readonly ClassField[];
  scope: Scope;
  home: JsObject;
}

const OPERATORS = new Map<ts.SyntaxKind, ArithmeticOperator>([
  [Kind.PlusToken, "+"],
  [Kind.MinusToken, "-"],
  [Kind.AsteriskToken, "*"],
  [Kind.SlashToken, "/"],
  [Kind.PercentToken, "%"],
]);

const RELATIONS = new Map<ts.SyntaxKind, Relation>([
  [Kind.LessThanToken, "<"],
  [Kind.LessThanEqualsToken, "<="],
  [Kind.GreaterThanToken, ">"],
  [Kind.GreaterThanEqualsToken, ">="],
]);

const MIRRORED: Record<Relation, Relation> = { "<": ">", "<=": ">=", ">": "<", ">=": "<=" };

const COMPOUND = new Map<ts.SyntaxKind, ts.SyntaxKind>([
  [Kind.PlusEqualsToken, Kind.PlusToken],
  [Kind.MinusEqualsToken, Kind.MinusToken],
  [Kind.AsteriskEqualsToken, Kind.AsteriskToken],
  [Kind.SlashEqualsToken, Kind.SlashToken],
  [Kind.PercentEqualsToken, Kind.PercentToken],
  [Kind.AsteriskAsteriskEqualsToken, Kind.AsteriskAsteriskToken],
  [Kind.AmpersandEqualsToken, Kind.AmpersandToken],
  [Kind.BarEqualsToken, Kind.BarToken],
  [Kind.CaretEqualsToken, Kind.CaretToken],
  [Kind.LessThanLessThanEqualsToken, Kind.LessThanLessThanToken],
  [Kind.GreaterThanGreaterThanEqualsToken, Kind.GreaterThanGreaterThanToken],
  [Kind.GreaterThanGreaterThanGreaterThanEqualsToken, Kind.GreaterThanGreaterThanGreaterThanToken],
  [Kind.AmpersandAmpersandEqualsToken, Kind.AmpersandAmpersandToken],
  [Kind.BarBarEqualsToken, Kind.BarBarToken],
  [Kind.QuestionQuestionEqualsToken, Kind.QuestionQuestionToken],
]);

type NumericOperation = (left: number, right: number) => number;

const BIGINT = new Map<ts.SyntaxKind, (left: bigint, right: bigint) => bigint>([
  [Kind.MinusToken, (left, right) => left - right],
  [Kind.AsteriskToken, (left, right) => left * right],
  [Kind.SlashToken, (left, right) => left / right],
  [Kind.PercentToken, (left, right) => left % right],
  [Kind.AsteriskAsteriskToken, (left, right) => left ** right],
  [Kind.AmpersandToken, (left, right) => left & right],
  [Kind.BarToken, (left, right) => left | right],
  [Kind.CaretToken, (left, right) => left ^ right],
  [Kind.LessThanLessThanToken, (left, right) => left << right],
  [Kind.GreaterThanGreaterThanToken, (left, right) => left >> right],
]);

const BIGINT_LIMITS = new Map<ts.SyntaxKind, string>([
  [Kind.SlashToken, "Division by zero"],
  [Kind.PercentToken, "Division by zero"],
  [Kind.AsteriskAsteriskToken, "Exponent must be positive"],
  [Kind.LessThanLessThanToken, "Maximum BigInt size exceeded"],
  [Kind.GreaterThanGreaterThanToken, "Maximum BigInt size exceeded"],
]);

const isMaybeOverLimit = (kind: ts.SyntaxKind, right: JsValue) => {
  if (typeof right !== "bigint") return true;
  return kind === Kind.AsteriskAsteriskToken
    ? right < 0n
    : right === 0n && (kind === Kind.SlashToken || kind === Kind.PercentToken);
};

const NUMERIC = new Map<ts.SyntaxKind, NumericOperation>([
  [Kind.MinusToken, (left, right) => left - right],
  [Kind.AsteriskToken, (left, right) => left * right],
  [Kind.SlashToken, (left, right) => left / right],
  [Kind.PercentToken, (left, right) => left % right],
  [Kind.AsteriskAsteriskToken, (left, right) => left ** right],
  [Kind.AmpersandToken, (left, right) => left & right],
  [Kind.BarToken, (left, right) => left | right],
  [Kind.CaretToken, (left, right) => left ^ right],
  [Kind.LessThanLessThanToken, (left, right) => left << right],
  [Kind.GreaterThanGreaterThanToken, (left, right) => left >> right],
  [Kind.GreaterThanGreaterThanGreaterThanToken, (left, right) => left >>> right],
]);

const COERCED: ReadonlySet<string> = new Set(["string", "number", "boolean"]);

const isErased = (node: ts.Node) =>
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) ||
  hasModifier(node, Kind.DeclareKeyword) ||
  (ts.isFunctionDeclaration(node) && node.body === undefined);

const isLexical = (list: ts.VariableDeclarationList) =>
  (list.flags & ts.NodeFlags.BlockScoped) !== 0;

const isNamedHolder = (node: ts.Node) => ts.isClassDeclaration(node) || ts.isEnumDeclaration(node);

const getLexicalNames = (node: ts.Node) => {
  const statements = ts.isBlock(node)
    ? node.statements
    : ts.isCaseBlock(node)
      ? node.clauses.flatMap((clause) => [...clause.statements])
      : [];
  return statements.flatMap((statement) =>
    ts.isVariableStatement(statement) && isLexical(statement.declarationList)
      ? statement.declarationList.declarations.flatMap((declaration) =>
          getBoundNames(declaration.name).map((name) => name.text),
        )
      : isNamedHolder(statement) && statement.name !== undefined
        ? [statement.name.text]
        : [],
  );
};

const STATEMENT_HOLDERS: ReadonlySet<ts.SyntaxKind> = new Set([
  Kind.Block,
  Kind.IfStatement,
  Kind.ForStatement,
  Kind.ForOfStatement,
  Kind.ForInStatement,
  Kind.WhileStatement,
  Kind.DoStatement,
  Kind.SwitchStatement,
  Kind.CaseBlock,
  Kind.CaseClause,
  Kind.DefaultClause,
  Kind.TryStatement,
  Kind.CatchClause,
  Kind.LabeledStatement,
  Kind.WithStatement,
]);

const findBlockFunctions = (
  node: ts.Node,
  hidden: readonly string[],
  options: { isNested: boolean },
): ts.FunctionDeclaration[] => {
  if (ts.isFunctionDeclaration(node)) {
    return options.isNested && node.name !== undefined && !hidden.includes(node.name.text)
      ? [node]
      : [];
  }
  if (!STATEMENT_HOLDERS.has(node.kind)) return [];
  const names = [...hidden, ...getLexicalNames(node)];
  const found: ts.FunctionDeclaration[] = [];
  ts.forEachChild(node, (child) => {
    found.push(...findBlockFunctions(child, names, { isNested: true }));
  });
  return found;
};

const findVariables = (node: ts.Node, names: Set<string>) => {
  if (STATEMENT_HOLDERS.has(node.kind)) {
    ts.forEachChild(node, (child) => findVariables(child, names));
    return;
  }
  if (ts.isVariableStatement(node) && !isErased(node)) findVariables(node.declarationList, names);
  if (!ts.isVariableDeclarationList(node) || isLexical(node)) return;
  for (const declaration of node.declarations) {
    for (const name of getBoundNames(declaration.name)) names.add(name.text);
  }
};

const isPropertyName = (node: ts.Identifier) => {
  const parent = node.parent;
  return (
    (ts.isPropertyAccessExpression(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isAccessor(parent) ||
      ts.isPropertyDeclaration(parent)) &&
    parent.name === node
  );
};

export const readUsage = (root: ts.Node): Usage => {
  let hasThis = false;
  let hasSuper = false;
  let isCallRead = false;
  const visit = (node: ts.Node, names: Set<string>, options: { isOwn: boolean }) => {
    if (ts.isIdentifier(node) && !isPropertyName(node)) names.add(node.text);
    if (node.kind === Kind.SuperKeyword) hasSuper = true;
    if (options.isOwn) {
      if (node.kind === Kind.ThisKeyword) hasThis = true;
      if (ts.isMetaProperty(node) || (ts.isIdentifier(node) && node.text === "arguments")) {
        isCallRead = true;
      }
    }
    const isInnerOwn =
      options.isOwn && (node === root || !ts.isFunctionLike(node) || ts.isArrowFunction(node));
    const isFunction =
      ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node);
    const inner = isFunction ? new Set<string>() : names;
    ts.forEachChild(node, (child) => visit(child, inner, { isOwn: isInnerOwn }));
    if (!isFunction) return;
    for (const parameter of node.parameters) {
      for (const name of getBoundNames(parameter.name)) inner.delete(name.text);
    }
    for (const name of inner) names.add(name);
  };
  const names = new Set<string>();
  visit(root, names, { isOwn: true });
  return { names, hasThis, hasSuper, isCallRead };
};

const ASYNC_FUNCTION: object = Object.getPrototypeOf(async () => {});
const GENERATOR_FUNCTION: GeneratorFunction = Object.getPrototypeOf(function* () {});
const ITERATOR_PROTOTYPE: object = Object.getPrototypeOf(GENERATOR_FUNCTION.prototype);
const ASYNC_GENERATOR_FUNCTION: AsyncGeneratorFunction = Object.getPrototypeOf(
  async function* () {},
);

const listIdentifiers = (file: ts.SourceFile): ReadonlyMap<string, readonly ts.Identifier[]> => {
  const identifiers = new Map<string, ts.Identifier[]>();
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node)) {
      const known = identifiers.get(node.text);
      if (known === undefined) identifiers.set(node.text, [node]);
      else known.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return identifiers;
};

const getOwner = (node: ts.Node) => ts.findAncestor(node.parent, ts.isFunctionLike);

const isRunningCode = (node: ts.Node): boolean =>
  !ts.isFunctionLike(node) &&
  (isInTarget(node) ||
    ts.isCallExpression(node) ||
    ts.isNewExpression(node) ||
    ts.isTaggedTemplateExpression(node) ||
    ts.forEachChild(node, isRunningCode) === true);

const listArguments = (
  node: ts.CallExpression | ts.NewExpression | ts.TaggedTemplateExpression,
): readonly ts.Expression[] => {
  if (!ts.isTaggedTemplateExpression(node)) return node.arguments ?? [];
  return ts.isTemplateExpression(node.template)
    ? node.template.templateSpans.map((span) => span.expression)
    : [];
};

const isScopeNode = (node: ts.Node) =>
  ts.isFunctionLike(node) ||
  ts.isBlock(node) ||
  ts.isCaseBlock(node) ||
  ts.isCatchClause(node) ||
  ts.isModuleBlock(node) ||
  ts.isSourceFile(node) ||
  ts.isForStatement(node) ||
  ts.isForInStatement(node) ||
  ts.isForOfStatement(node);

const isVisibleFrom = (declared: ts.Identifier, node: ts.Node) => {
  const holder = ts.findAncestor(declared.parent.parent, isScopeNode);
  return ts.findAncestor(node, (outer) => outer === holder) !== undefined;
};

const isMaybeAssigned = (nodes: readonly ts.Identifier[], part: ts.Node) => {
  const owner = getOwner(part);
  const declared = nodes.filter(isDeclared);
  const assigned = nodes.filter((node) => isInTarget(node) || (isDeclared(node) && isVar(node)));
  if (assigned.length === 0) return false;
  return (
    owner === undefined ||
    declared.length !== 1 ||
    getOwner(declared[0]) !== owner ||
    assigned.some(
      (node) =>
        getOwner(node) !== owner || ts.findAncestor(node, (outer) => outer === part) !== undefined,
    )
  );
};

const isGenerator = (node: ts.Node | undefined) =>
  node !== undefined && "asteriskToken" in node && node.asteriskToken !== undefined;

const isIteratedCall = (node: ts.CallExpression) => {
  const outer = getOutermostCast(node).parent;
  return (
    ts.isForOfStatement(outer) ||
    ts.isSpreadElement(outer) ||
    (ts.isYieldExpression(outer) && outer.asteriskToken !== undefined)
  );
};

const isSuspending = (node: ts.Node): boolean =>
  !ts.isFunctionLike(node) &&
  (ts.isYieldExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.forEachChild(node, isSuspending) === true);

const isUsingList = (node: ts.Node) =>
  (node.flags & ts.NodeFlags.AwaitUsing) === ts.NodeFlags.Using;

const isUsing = (part: ts.Statement): part is ts.VariableStatement =>
  ts.isVariableStatement(part) && isUsingList(part.declarationList);

const isTargetOf = (node: ts.BreakOrContinueStatement, outer: ts.Node) =>
  node.label === undefined
    ? ts.isIterationStatement(outer, false) ||
      (ts.isBreakStatement(node) && ts.isSwitchStatement(outer))
    : ts.isLabeledStatement(outer) && outer.label.text === node.label.text;

const listExits = (part: ts.Statement) => {
  const exits: ts.Statement[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node)) exits.push(node);
    if (ts.isBreakOrContinueStatement(node)) {
      const target = ts.findAncestor(node, (outer) => outer === part || isTargetOf(node, outer));
      if (target === part && !isTargetOf(node, part)) exits.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(part);
  return exits;
};

const listDeclaredNames = (part: ts.Statement) => {
  if (ts.isVariableStatement(part)) {
    return part.declarationList.declarations.flatMap((declaration) =>
      getBoundNames(declaration.name).map((name) => name.text),
    );
  }
  return isNamedHolder(part) && part.name !== undefined ? [part.name.text] : [];
};

const isMakingBoolean = (node: ts.Expression) =>
  ts.isPrefixUnaryExpression(node)
    ? node.operator === Kind.ExclamationToken
    : ts.isBinaryExpression(node) &&
      ((node.operatorToken.kind >= Kind.LessThanToken &&
        node.operatorToken.kind <= Kind.ExclamationEqualsEqualsToken) ||
        node.operatorToken.kind === Kind.InKeyword ||
        node.operatorToken.kind === Kind.InstanceOfKeyword);

const getGiven = (part: ts.Statement) => {
  if (ts.isReturnStatement(part)) return part.expression;
  if (ts.isVariableStatement(part)) {
    const declarations = part.declarationList.declarations;
    const isSingle = declarations.length === 1 && ts.isIdentifier(declarations[0].name);
    return isSingle ? declarations[0].initializer : undefined;
  }
  const assignment = ts.isExpressionStatement(part) ? part.expression : undefined;
  return assignment !== undefined &&
    ts.isBinaryExpression(assignment) &&
    assignment.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isIdentifier(assignment.left)
    ? assignment.right
    : undefined;
};

const listAssignedNames = (part: ts.Statement) => {
  if (!ts.isExpressionStatement(part)) return [];
  const names = new Map<string, ts.Identifier>();
  const inner = new Map<string, ts.Identifier>();
  const visit = (node: ts.Node, found: Map<string, ts.Identifier>) => {
    if (ts.isIdentifier(node) && isInTarget(node)) found.set(node.text, node);
    ts.forEachChild(node, (child) => visit(child, ts.isFunctionLike(node) ? inner : found));
  };
  visit(part, names);
  return [...names.values()].filter((node) => !inner.has(node.text));
};

const isNamingInner = (part: ts.Statement, exit: ts.Node) => {
  const inner = new Set<string>();
  const declare = (node: ts.Node) => {
    if (ts.isIdentifier(node) && isDeclared(node)) inner.add(node.text);
    ts.forEachChild(node, declare);
  };
  declare(part);
  const isNamed = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && inner.has(node.text)) || ts.forEachChild(node, isNamed) === true;
  return isNamed(exit);
};

const isRunningText = (node: ts.Node, name: string) => {
  const callee = getOutermostCast(node);
  if (!ts.isCallExpression(callee.parent) || callee.parent.expression !== callee) return false;
  const text = callee.parent.arguments[0];
  return (
    text === undefined ||
    !ts.isStringLiteralLike(text) ||
    /\\|eval|arguments/.test(text.text) ||
    text.text.includes(name)
  );
};

const isUnnamed = (
  node: ts.Expression,
): node is ts.ArrowFunction | ts.FunctionExpression | ts.ClassExpression =>
  ts.isArrowFunction(node) ||
  ((ts.isFunctionExpression(node) || ts.isClassExpression(node)) && node.name === undefined);

/** Runs a program's code over a heap, whose values may depend on the state. */
export const createInterpreter = (
  heap: Heap,
  realm: ReturnType<typeof createGlobals>,
  checker: ts.TypeChecker,
) => {
  const globals = realm.globals;
  const classes = new Map<JsObject, ClassParts>();
  const loopRules: { find: GetLoopRule | undefined } = { find: undefined };

  const hoisted = new Set<ts.Node>();

  const open: ("try" | "subject")[] = [];
  let subjectScope: Scope | undefined;
  const generators = new WeakMap<JsObject, RunGenerator>();
  const iterateItself = heap.get(
    heap.getHosted(ITERATOR_PROTOTYPE, "Iterator's prototype"),
    Symbol.iterator,
  );
  let iterated: JsValue;

  const files = new Set<ts.SourceFile>();
  const identifiers = new Map<ts.SourceFile, ReturnType<typeof listIdentifiers>>();

  const createScope = (parent: Scope | undefined, frame = parent?.frame): Scope => ({
    id: heap.createId(),
    parent,
    frame: getPresent(frame),
    bindings: new Map(),
    privateNames: undefined,
  });

  const declare = (scope: Scope, name: string, kind: Binding["kind"]) => {
    const binding = heap.createBinding(name, kind);
    scope.bindings.set(name, binding);
    return binding;
  };

  const initialize = (scope: Scope, name: string, value: Stored) => {
    const binding = getPresent(scope.bindings.get(name));
    heap.setBinding(binding, value);
    binding.isInitialized = true;
  };

  const find = (scope: Scope, name: string): Binding | undefined => {
    for (let inner: Scope | undefined = scope; inner !== undefined; inner = inner.parent) {
      const binding = inner.bindings.get(name);
      if (binding !== undefined) return binding;
    }
    return undefined;
  };

  const requireInitialized = (binding: Binding) => {
    if (binding.isInitialized) return;
    throw heap.createError(
      "ReferenceError",
      `Cannot access '${binding.name}' before initialization`,
    );
  };

  const listNamed = (file: ts.SourceFile, name: string) => {
    const known = identifiers.get(file) ?? listIdentifiers(file);
    identifiers.set(file, known);
    return known.get(name) ?? [];
  };

  const isReadingCode = (file: ts.SourceFile, name: string) =>
    listNamed(file, "eval").some((node) => isRunningText(node, name)) ||
    (!ts.isExternalModule(file) && listNamed(file, "arguments").length > 0);

  const isDeclaration = (value: JsValue, binding: Binding) =>
    value instanceof JsObject &&
    value.code !== undefined &&
    ts.isFunctionDeclaration(value.code) &&
    value.code.name?.text === binding.name &&
    !listNamed(value.code.getSourceFile(), binding.name).some(isInTarget);

  const isKeptBySkipped = (binding: Binding) => {
    const skipped = heap.listSkipped();
    if (
      heap.unread !== undefined ||
      heap.getReach() !== undefined ||
      heap.isOld(binding) ||
      skipped.length === 0 ||
      [...files].some(
        (file) =>
          isReadingCode(file, binding.name) && listNamed(file, binding.name).some(isDeclared),
      )
    ) {
      return false;
    }
    const nodes = [...files].flatMap((file) => listNamed(file, binding.name));
    return skipped.every((part) => !isMaybeAssigned(nodes, part));
  };

  const listNames = (name: string) =>
    [...files].some((file) => isReadingCode(file, name))
      ? undefined
      : [...files].flatMap((file) => listNamed(file, name)).filter((node) => !isInHelper(node));

  const getHeld = (binding: Binding): Held => ({
    values: binding.isInitialized ? [heap.resolve(binding.value)] : [],
  });

  const applyKnown = (kind: ts.SyntaxKind, left: JsValue, right: JsValue) => {
    try {
      return heap.handle(() => applyBinary(kind, left, right));
    } catch (error) {
      if (error instanceof Thrown) return undefined;
      throw error;
    }
  };

  const createProgram = (binding: Binding, used: ts.Identifier, scope: Scope) => {
    if (heap.unread !== undefined || (heap.isOld(binding) && !heap.isRunningUnread())) {
      return undefined;
    }
    const own = getValueSymbol(checker, used);
    const declaration = own?.valueDeclaration;
    let holder: Scope | undefined = scope;
    while (holder !== undefined && holder.bindings.get(binding.name) !== binding) {
      holder = holder.parent;
    }
    if (declaration === undefined || holder === undefined) return undefined;
    const outer = holder;
    const program: Program = {
      checker,
      skipped: heap.listSkipped(),
      listNames,
      apply: applyKnown,
      getHeld: (symbol) => {
        if (symbol === own) return getHeld(binding);
        const visible = (listNames(symbol.name) ?? [])
          .filter(isDeclared)
          .filter((node) => isVisibleFrom(node, declaration));
        const isOnly =
          visible.length > 0 && visible.every((node) => getValueSymbol(checker, node) === symbol);
        const other = isOnly ? find(outer, symbol.name) : undefined;
        return other === undefined || heap.isOld(other) ? undefined : getHeld(other);
      },
    };
    return { program, outer };
  };

  const findAssigned = (binding: Binding, used: ts.Identifier, scope: Scope) => {
    const found = createProgram(binding, used, scope);
    const assigned = found && getAssigned(used, found.program);
    return assigned && { assigned, outer: found.outer };
  };

  const createCount = (width: number) =>
    getPresent(heap.createUnknownCount)(heap.nameUnknown("a count of skipped code"), width);

  const createInRange = (range: Range): JsValue => {
    const scaled = Number.isFinite(range.low)
      ? applyBinary(
          Kind.PlusToken,
          range.low * range.scale,
          createCount((range.high - range.low) * range.scale),
        )
      : applyBinary(
          Kind.MinusToken,
          Number.isFinite(range.high) ? range.high * range.scale : createCount(Infinity),
          createCount(Infinity),
        );
    if (range.start === undefined) {
      return range.scale === 1 ? scaled : applyBinary(Kind.SlashToken, scaled, range.scale);
    }
    const start =
      range.scale === 1 ? range.start : applyBinary(Kind.AsteriskToken, range.start, range.scale);
    const moved = applyBinary(Kind.PlusToken, start, scaled);
    return range.scale === 1 ? moved : applyBinary(Kind.SlashToken, moved, range.scale);
  };

  const createOfType = (type: PartType): JsValue => {
    if (type === "string") {
      return getPresent(heap.createUnknownText)(heap.nameUnknown("a text of skipped code"));
    }
    if (type === "boolean") return heap.test(heap.createUnknown("boolean"));
    return type === "number"
      ? heap.createUnknown("number")
      : heap.createSkipped("what skipped code gives", type);
  };

  const choosePart = (part: Part): JsValue => {
    if (part.kind === "constant") return part.value;
    if (part.kind === "range") return createInRange(part);
    const value = createOfType(part.type);
    if (part.isNatural) heap.keepNatural(value);
    return value;
  };

  const choose = <Item>(items: readonly Item[]) =>
    items.find(
      (_item, index) => index === items.length - 1 || heap.test(heap.createUnknown("boolean")),
    );

  const setAssigned = (assigned: Assigned, outer: Scope) => {
    const row = choose(assigned.rows);
    for (const [index, symbol] of assigned.symbols.entries()) {
      const part = row?.[index];
      heap.setBinding(
        getPresent(outer.bindings.get(symbol.name)),
        part === undefined ? undefined : choosePart(part),
      );
    }
  };

  const settleField = (
    target: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    object: JsValue,
    key: JsValue | PrivateName,
    scope: Scope,
    use: "read" | "write",
  ) => {
    const holder = skipCasts(target.expression);
    if (
      !(object instanceof JsObject) ||
      typeof key !== "string" ||
      !ts.isIdentifier(holder) ||
      !(heap.isUnread(object) || heap.isUnreadField(object, key))
    ) {
      return;
    }
    const binding = find(scope, holder.text);
    const program = binding && createProgram(binding, holder, scope)?.program;
    const found = program && getAssignedField(holder, target, program);
    if (found === undefined) return;
    if (heap.isUnread(object)) heap.splitObject(object, found.written);
    if (!heap.isUnreadField(object, key)) return;
    if (use === "write") {
      heap.keepField(object, key, undefined);
      return;
    }
    const part = choose(found.values ?? []);
    if (part !== undefined) heap.keepField(object, key, choosePart(part));
    else if (!heap.isOld(object)) {
      heap.keepField(object, key, heap.createSkipped("what skipped code gives"));
    }
  };

  const isBindingUnread = (binding: Binding) =>
    binding.kind === "variable" &&
    heap.isUnread(binding) &&
    !isDeclaration(heap.resolve(binding.value), binding) &&
    !isKeptBySkipped(binding);

  const readBinding = (binding: Binding) => {
    requireInitialized(binding);
    if (isBindingUnread(binding)) throw heap.createUnread();
    return heap.resolve(binding.value);
  };

  const readVariable = (binding: Binding, used: ts.Identifier, scope: Scope) => {
    requireInitialized(binding);
    if (heap.unread === undefined && isInHelper(used)) return heap.resolve(binding.value);
    if (isBindingUnread(binding)) {
      const found = findAssigned(binding, used, scope);
      if (found !== undefined) setAssigned(found.assigned, found.outer);
      else if (heap.unread === undefined && !heap.isOld(binding)) {
        heap.setBinding(binding, heap.createSkipped("what skipped code gives"));
      }
    }
    return readBinding(binding);
  };

  const getArguments = (frame: Frame) => {
    frame.argumentList ??= realm.createArguments(frame.args ?? [], frame.callee, frame.shared);
    return frame.argumentList;
  };

  const readName = (node: ts.Identifier, scope: Scope): JsValue => {
    const binding = find(scope, node.text);
    if (binding !== undefined) return readVariable(binding, node, scope);
    const isNamingGlobal =
      node.text !== "arguments" &&
      (heap.isChangedByCaller(globals, node.text) || heap.has(globals, node.text));
    if (isNamingGlobal) return heap.get(globals, node.text);
    if (node.text === "arguments" && scope.frame.args !== undefined)
      return getArguments(scope.frame);
    throw heap.createError("ReferenceError", `${node.text} is not defined`);
  };

  const writeName = (node: ts.Identifier, value: JsValue, scope: Scope) => {
    const binding = find(scope, node.text);
    if (binding === undefined) {
      if (scope.frame.isStrict && !heap.has(globals, node.text)) {
        throw heap.createError("ReferenceError", `${node.text} is not defined`);
      }
      write(globals, node.text, value, scope);
      return;
    }
    requireInitialized(binding);
    if (binding.kind === "constant" || (binding.kind === "name" && scope.frame.isStrict)) {
      throw heap.createError("TypeError", "Assignment to constant variable.");
    }
    if (binding.kind === "name") return;
    heap.setBinding(binding, value);
  };

  const toMemberKey = (object: JsValue, key: JsValue, verb: "read" | "set") => {
    if (key instanceof JsObject && isNullish(object)) {
      throw heap.createError("TypeError", `Cannot ${verb} properties of ${String(object)}`);
    }
    return heap.toKey(key);
  };

  const write = (object: JsValue, key: JsValue | PrivateName, value: JsValue, scope: Scope) => {
    if (key instanceof PrivateName) {
      heap.writePrivate(object, key, value);
      return;
    }
    const name = toMemberKey(object, key, "set");
    if (scope.frame.isStrict) heap.set(object, name, value);
    else if (object instanceof JsObject) heap.trySet(object, name, value, object);
    else heap.getObject(object);
  };

  const read = (object: JsValue, key: JsValue | PrivateName) =>
    key instanceof PrivateName
      ? heap.readPrivate(object, key)
      : heap.get(object, toMemberKey(object, key, "read"));

  const isNullish = heap.isNullish;

  const isTruthy = (value: JsValue) => heap.test(heap.readTruth(value));

  const getReceiver = (scope: Scope) => {
    if (scope.frame.instance === "missing") {
      throw heap.createError("ReferenceError", "Must call super constructor before using 'this'");
    }
    const receiver = scope.frame.receiver;
    if (!scope.frame.isStrict && !(receiver instanceof JsObject)) {
      throw heap.refuse("this of a method that isn't in strict code and is called on a primitive");
    }
    return receiver;
  };

  const readPrivateName = (name: ts.PrivateIdentifier, scope: Scope): PrivateName => {
    for (let inner: Scope | undefined = scope; inner !== undefined; inner = inner.parent) {
      const found = inner.privateNames?.get(name.text);
      if (found !== undefined) return found;
    }
    throw new TlaTypeScriptError(`tla-ts finds no class that declares ${name.text}`, name);
  };

  const readPropertyName = (name: ts.PropertyName, scope: Scope): Key => {
    if (ts.isComputedPropertyName(name)) return heap.toKey(evaluate(name.expression, scope));
    if (ts.isBigIntLiteral(name)) return String(BigInt(name.text.slice(0, -1)));
    return ts.isNumericLiteral(name) ? String(Number(name.text)) : name.text;
  };

  const getRest = (value: JsValue, used: readonly Key[]) => {
    if (!(value instanceof JsObject)) throw heap.refuse("the rest of a value that isn't an object");
    const unknownKeys = heap.readUnknownKeys(value);
    const rest = heap.createPlain(
      (heap.listAddedKeys(value) ?? heap.getCopiedKeys(value)).flatMap((key): [Key, JsValue][] =>
        used.some((own) => heap.isSameMember(own, key)) ||
        heap.getOwn(value, key)?.isEnumerable !== true
          ? []
          : [[key, heap.get(value, key)]],
      ),
    );
    if (unknownKeys !== undefined) {
      const missing = new Set([
        ...unknownKeys.missing,
        ...getOrderedKeys(value).filter((key) => !rest.properties.has(key)),
        ...used,
      ]);
      rest.unknownKeys = { source: unknownKeys.source, missing, isPrototypeUnknown: false };
    }
    return rest;
  };

  const assignPart = (
    target: ts.Node,
    initializer: ts.Expression | undefined,
    value: JsValue,
    scope: Scope,
    kind: AssignmentKind,
    assign?: Assign,
  ) => {
    if (ts.isBinaryExpression(target) && target.operatorToken.kind === Kind.EqualsToken) {
      assignPart(target.left, target.right, value, scope, kind, assign);
      return;
    }
    const part =
      value !== undefined || initializer === undefined
        ? value
        : ts.isIdentifier(target)
          ? evaluateNamed(initializer, target.text, scope)
          : evaluate(initializer, scope);
    if (assign !== undefined) assign(part);
    else if (
      ts.isObjectBindingPattern(target) ||
      ts.isObjectLiteralExpression(target) ||
      ts.isArrayBindingPattern(target) ||
      ts.isArrayLiteralExpression(target)
    ) {
      destructure(target, part, scope, kind);
    } else {
      const name = ts.isExpression(target) ? skipCasts(target) : target;
      if (!ts.isIdentifier(name)) throw heap.refuse(`a write to ${name.getText()}`);
      if (kind === "initialize") initialize(scope, name.text, part);
      else writeName(name, part, scope);
    }
  };

  const requireDefined = (value: JsValue) => {
    if (isNullish(value)) {
      throw heap.createError("TypeError", `Cannot destructure '${String(value)}'`);
    }
  };

  const destructure = (
    pattern: ts.BindingPattern | ts.ObjectLiteralExpression | ts.ArrayLiteralExpression,
    value: JsValue,
    scope: Scope,
    kind: AssignmentKind,
  ) => {
    if (ts.isObjectBindingPattern(pattern)) {
      requireDefined(value);
      const used: Key[] = [];
      for (const element of pattern.elements) {
        if (element.dotDotDotToken !== undefined) {
          assignPart(element.name, undefined, getRest(value, used), scope, kind);
          continue;
        }
        const name = element.propertyName ?? element.name;
        const key =
          ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)
            ? undefined
            : readPropertyName(name, scope);
        if (key === undefined) continue;
        used.push(key);
        assignPart(element.name, element.initializer, heap.get(value, key), scope, kind);
      }
      return;
    }
    if (ts.isObjectLiteralExpression(pattern)) {
      requireDefined(value);
      const used: Key[] = [];
      for (const property of pattern.properties) {
        if (ts.isSpreadAssignment(property)) {
          const assign = resolveMember(property.expression, scope);
          assignPart(property.expression, undefined, getRest(value, used), scope, kind, assign);
        } else if (ts.isShorthandPropertyAssignment(property)) {
          used.push(property.name.text);
          const initializer = property.objectAssignmentInitializer;
          const part = heap.get(value, property.name.text);
          assignPart(property.name, initializer, part, scope, kind);
        } else if (ts.isPropertyAssignment(property)) {
          const key = readPropertyName(property.name, scope);
          used.push(key);
          const target = property.initializer;
          const assign = resolveMember(target, scope);
          assignPart(target, undefined, heap.get(value, key), scope, kind, assign);
        }
      }
      return;
    }
    const values = iterate(heap, value);
    const assignElements = () => {
      for (const element of pattern.elements) {
        if (ts.isOmittedExpression(element)) {
          values.next();
          continue;
        }
        const isBinding = ts.isBindingElement(element);
        if (isBinding ? element.dotDotDotToken !== undefined : ts.isSpreadElement(element)) {
          const target = isBinding
            ? element.name
            : ts.isSpreadElement(element)
              ? element.expression
              : element;
          const assign = resolveMember(target, scope);
          assignPart(target, undefined, heap.createArray([...values]), scope, kind, assign);
          break;
        }
        const target = isBinding ? element.name : element;
        const assign = resolveMember(target, scope);
        const next = values.next();
        const part = next.done === true ? undefined : next.value;
        assignPart(target, isBinding ? element.initializer : undefined, part, scope, kind, assign);
      }
    };
    closeAfter(values, () => heap.handle(assignElements));
  };

  const declareStatements = (statements: readonly ts.Statement[], scope: Scope) => {
    for (const statement of statements) {
      if (isErased(statement)) continue;
      if (ts.isVariableStatement(statement) && isLexical(statement.declarationList)) {
        declareList(statement.declarationList, scope);
      } else if (isNamedHolder(statement)) {
        declare(scope, statement.name?.text ?? "default", "variable");
      } else if (ts.isFunctionDeclaration(statement)) {
        const name = statement.name?.text ?? "default";
        declare(scope, name, "variable");
        initialize(scope, name, createFunction(statement, scope, { name, home: undefined }));
      }
    }
  };

  const declareList = (list: ts.VariableDeclarationList, scope: Scope) => {
    const kind = (list.flags & ts.NodeFlags.Const) !== 0 ? "constant" : "variable";
    for (const declaration of list.declarations) {
      for (const name of getBoundNames(declaration.name)) declare(scope, name.text, kind);
    }
  };

  const declareVariables = (node: ts.Node, scope: Scope) => {
    const names = new Set<string>();
    ts.forEachChild(node, (child) => findVariables(child, names));
    if (!scope.frame.isStrict) {
      const lexical = ts.isSourceFile(node) ? [] : getLexicalNames(node);
      ts.forEachChild(node, (child) => {
        for (const declaration of findBlockFunctions(child, lexical, { isNested: false })) {
          const name = getPresent(declaration.name).text;
          if (scope.bindings.has(name)) continue;
          hoisted.add(declaration);
          names.add(name);
        }
      });
    }
    for (const name of names) {
      if (scope.bindings.has(name)) continue;
      declare(scope, name, "variable");
      initialize(scope, name, undefined);
    }
  };

  const runFunction = (
    node: FunctionLike,
    closure: Scope,
    frame: Frame,
    args: readonly JsValue[],
  ): JsValue => {
    const body = getPresent(node.body);
    const scope = createScope(closure, frame);
    const isSubject = heap.isStartingSubject;
    heap.isStartingSubject = false;
    if (isSubject) subjectScope = scope;
    if (heap.isInterrupted() || heap.unread !== undefined) heap.node = node;
    const parameters = getPassedParameters(node);
    for (const parameter of parameters) {
      for (const name of getBoundNames(parameter.name)) declare(scope, name.text, "variable");
    }
    if (
      !frame.isStrict &&
      !ts.isArrowFunction(node) &&
      parameters.every(
        (parameter) =>
          ts.isIdentifier(parameter.name) &&
          parameter.initializer === undefined &&
          parameter.dotDotDotToken === undefined,
      )
    ) {
      frame.shared = parameters.map((parameter) =>
        getPresent(scope.bindings.get(parameter.name.getText())),
      );
    }
    for (const [index, parameter] of parameters.entries()) {
      if (ts.isParameterPropertyDeclaration(parameter, node)) {
        throw heap.refuse(`the parameter property ${parameter.getText()}: declare a field`);
      }
      const value =
        parameter.dotDotDotToken === undefined ? args[index] : heap.createArray(args.slice(index));
      assignPart(parameter.name, parameter.initializer, value, scope, "initialize");
    }
    if (isGenerator(node)) frame.generator?.start();
    if (!ts.isBlock(body)) {
      return isSubject ? evaluateSubject(body, scope) : evaluate(body, scope);
    }
    declareVariables(body, scope);
    declareStatements(body.statements, scope);
    const completion = isSubject ? executeSubject(body, scope) : executeAll(body.statements, scope);
    return completion?.kind === "return" ? completion.value : undefined;
  };

  const getSourceText = (node: ts.Node) => () => {
    const file = node.getSourceFile();
    const text = /\.[cm]?tsx?$/.test(file.fileName) ? stripTypes(file) : file.text;
    return text.slice(node.getStart(), node.end).replace(/^static\s+/, "");
  };

  const createClosure = (node: FunctionLike, scope: Scope, options: FunctionOptions): Closure => {
    const usage = options.usage ?? readUsage(node);
    const isArrow = ts.isArrowFunction(node);
    const home = isArrow ? scope.frame.home : options.home;
    if (usage.hasSuper && home !== undefined && !heap.isOld(home)) {
      throw heap.refuse("a use of super in a function that a step makes in the state");
    }
    if (isArrow && usage.isCallRead && !heap.isOld(scope)) {
      throw heap.refuse("arguments or new.target in a function that a step makes in the state");
    }
    const bindings = new Map<string, Binding>();
    let outer: Scope | undefined = scope;
    while (outer !== undefined && !heap.isOld(outer)) {
      if (outer.privateNames !== undefined) {
        throw heap.refuse("a method of a class that a step makes in the state");
      }
      for (const [name, binding] of outer.bindings) {
        if (usage.names.has(name) && !bindings.has(name)) bindings.set(name, binding);
      }
      outer = outer.parent;
    }
    const isBound = isArrow && usage.hasThis;
    if (isBound && scope.frame.instance === "missing") {
      throw heap.refuse("a function in the state that a constructor makes before it calls super");
    }
    return {
      node,
      bindings: [...bindings.values()],
      receiver: isBound ? scope.frame.receiver : undefined,
      create: (copies) => {
        const frame: Frame = heap.isOld(scope)
          ? { ...scope.frame }
          : { ...createStaticFrame(undefined, home), isStrict: scope.frame.isStrict };
        const inner = createScope(outer, frame);
        for (const binding of copies) inner.bindings.set(binding.name, binding);
        return {
          value: createFunction(node, inner, { ...options, usage }),
          setReceiver: (receiver) => {
            frame.receiver = receiver;
          },
        };
      },
    };
  };

  const createFunction = (node: FunctionLike, scope: Scope, options: FunctionOptions): JsObject => {
    const isArrow = ts.isArrowFunction(node);
    const parameters = getPassedParameters(node);
    const optional = parameters.findIndex(
      (parameter) => parameter.initializer !== undefined || parameter.dotDotDotToken !== undefined,
    );
    const isStrict =
      options.isStrict === true ||
      scope.frame.isStrict ||
      (node.body !== undefined && ts.isBlock(node.body) && hasUseStrict(node.body.statements));
    const isAsync = hasModifier(node, Kind.AsyncKeyword);
    const isGenerating = isGenerator(node);
    const isPausing = isAsync || isGenerating;
    const isConstructor =
      !isPausing && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node));
    const created = heap.createFunction(
      options.name,
      optional === -1 ? parameters.length : optional,
      (receiver, args, newTarget) => {
        const isIterated = iterated === created;
        iterated = undefined;
        if (isPausing && !isIterated)
          throw heap.refuseValue(`a call of ${options.name || "a function"}, which suspends`);
        if (isArrow) return runFunction(node, scope, scope.frame, args);
        const made =
          newTarget !== undefined
            ? createInstance(newTarget)
            : !isStrict && isNullish(receiver)
              ? globals
              : receiver;
        const frame: Frame = {
          isStrict,
          receiver: made,
          instance: "ready",
          callee: created,
          newTarget,
          home: options.home,
          args,
          argumentList: undefined,
          generator: undefined,
          shared: undefined,
        };
        if (isIterated) {
          const generator = heap.createObject("Object", null);
          const start = () => {
            generator.prototype = readGeneratorPrototype(created);
          };
          generators.set(generator, (give) => {
            const giveOpen = (value: JsValue) => {
              try {
                give(value);
              } catch (error) {
                if (error instanceof Left) requireGeneratorMethod(generator, "return");
                throw error;
              }
            };
            const inner: Frame = { ...frame, generator: { start, give: giveOpen } };
            return heap.nest(() => runFunction(node, scope, inner, args));
          });
          return generator;
        }
        const result = runFunction(node, scope, frame, args);
        return newTarget !== undefined && !heap.testObject(result) ? made : result;
      },
      () => {
        const usage = options.usage ?? readUsage(node);
        const frame = scope.frame;
        const isFrameRead = isArrow && (usage.hasThis || usage.hasSuper || usage.isCallRead);
        return [
          options.home,
          ...(isFrameRead
            ? [
                frame.receiver,
                frame.callee,
                frame.newTarget,
                frame.home,
                frame.argumentList,
                ...(frame.args ?? []),
              ]
            : []),
        ];
      },
    );
    created.source = getSourceText(node);
    created.getClosure = () => createClosure(node, scope, options);
    created.code = node;
    created.findBinding = (name) => find(scope, name);
    if (isGenerating) {
      const host = isAsync ? ASYNC_GENERATOR_FUNCTION : GENERATOR_FUNCTION;
      created.prototype = heap.getHosted(host, "generator function's prototype");
      const prototype = heap.createObject(
        "Object",
        heap.getHosted(host.prototype, "generator's prototype"),
      );
      created.properties.set("prototype", {
        ...createDataProperty(prototype),
        isEnumerable: false,
        isConfigurable: false,
      });
    } else if (isAsync) {
      created.prototype = heap.getHosted(ASYNC_FUNCTION, "async function's prototype");
    }
    if (!isConstructor) return created;
    created.isConstructor = true;
    const prototype = heap.createPlain();
    heap.defineHidden(prototype, "constructor", created);
    created.properties.set("prototype", {
      ...createDataProperty(prototype),
      isEnumerable: false,
      isConfigurable: false,
    });
    return created;
  };

  const requireGeneratorMethod = (generator: JsObject, key: "next" | "return") => {
    const method = heap.getHosted(GENERATOR_FUNCTION.prototype[key], key);
    if (!isOwnMethod(heap, generator, key, method)) {
      throw heap.refuseValue("a generator whose methods changed");
    }
  };

  const readGeneratorPrototype = (created: JsObject) => {
    const given = heap.get(created, "prototype");
    const prototype = heap.isObject(given)
      ? given
      : heap.getHosted(GENERATOR_FUNCTION.prototype, "generator's prototype");
    requireGeneratorMethod(prototype, "next");
    if (!isOwnMethod(heap, prototype, Symbol.iterator, iterateItself)) {
      throw heap.refuseValue("a generator whose methods changed");
    }
    return prototype;
  };

  const createInstance = (newTarget: JsObject) => {
    const prototype = heap.get(newTarget, "prototype");
    return heap.createObject(
      "Object",
      heap.isObject(prototype) ? prototype : heap.getPrototype("Object"),
    );
  };

  const getMemberName = (key: MemberKey) =>
    key instanceof PrivateName
      ? key.text
      : typeof key === "symbol"
        ? key.description === undefined
          ? ""
          : `[${key.description}]`
        : key instanceof TextKey
          ? ""
          : key;

  const nameByText = (named: JsObject, key: TextKey, prefix: string) =>
    heap.setMember(named, "name", {
      ...createDataProperty(heap.joinTexts(prefix, key.text)),
      isWritable: false,
      isEnumerable: false,
    });

  const createPrivateMethods = (
    members: readonly (ts.MethodDeclaration | ts.AccessorDeclaration)[],
    scope: Scope,
    home: JsObject,
  ): PrivateMethod[] => {
    const methods = new Map<PrivateName, Property>();
    for (const member of members) {
      if (!ts.isPrivateIdentifier(member.name)) continue;
      const name = readPrivateName(member.name, scope);
      const method = createFunction(member, scope, { name: name.text, home, isStrict: true });
      const known = methods.get(name);
      const old = known?.kind === "accessor" ? known : undefined;
      methods.set(
        name,
        ts.isMethodDeclaration(member)
          ? { ...createDataProperty(method), isWritable: false }
          : {
              kind: "accessor",
              get: ts.isGetAccessor(member) ? method : old?.get,
              set: ts.isSetAccessor(member) ? method : old?.set,
              isEnumerable: false,
              isConfigurable: false,
            },
      );
    }
    for (const [name, property] of methods) name.shared = property;
    return [...methods].map((method) => ({ name: method[0], property: method[1] }));
  };

  const defineMember = (
    object: JsObject,
    member: ts.MethodDeclaration | ts.AccessorDeclaration,
    scope: Scope,
    options: { isEnumerable: boolean },
  ) => {
    const key = readPropertyName(member.name, scope);
    const method = createFunction(member, scope, {
      name: getMemberName(key),
      home: object,
      isStrict: ts.isClassLike(member.parent),
    });
    if (key instanceof TextKey) {
      const isGetter = ts.isGetAccessor(member);
      nameByText(method, key, isGetter ? "get " : ts.isSetAccessor(member) ? "set " : "");
    }
    if (ts.isMethodDeclaration(member)) {
      heap.define(object, key, {
        ...createDataProperty(method),
        isEnumerable: options.isEnumerable,
      });
      return;
    }
    const known = object.properties.get(key);
    const old = known?.kind === "accessor" ? known : undefined;
    heap.define(object, key, {
      kind: "accessor",
      get: ts.isGetAccessor(member) ? method : old?.get,
      set: ts.isSetAccessor(member) ? method : old?.set,
      isEnumerable: options.isEnumerable,
      isConfigurable: true,
    });
  };

  const createStaticFrame = (receiver: JsValue, home: JsObject | undefined): Frame => ({
    isStrict: true,
    receiver,
    instance: "ready",
    callee: undefined,
    newTarget: undefined,
    home,
    args: undefined,
    argumentList: undefined,
    generator: undefined,
    shared: undefined,
  });

  const defineField = (object: JsObject, key: MemberKey, value: JsValue) => {
    const property = createDataProperty(value);
    if (key instanceof PrivateName) heap.addPrivate(object, key, property);
    else if (!heap.define(object, key, property)) {
      throw heap.createError("TypeError", `Cannot define property ${String(key)}`);
    }
  };

  const initializeFields = (parts: ClassParts, receiver: JsValue) => {
    if (!(receiver instanceof JsObject)) return;
    const scope = createScope(parts.scope, createStaticFrame(receiver, parts.home));
    for (const method of parts.methods) heap.addPrivate(receiver, method.name, method.property);
    for (const field of parts.fields) {
      const initializer = field.node.initializer;
      const value =
        initializer === undefined ? undefined : evaluateMember(initializer, field.key, scope);
      defineField(receiver, field.key, value);
    }
  };

  const createClass = (node: ts.ClassLikeDeclaration, name: string, outer: Scope): JsObject => {
    const refused = [node, ...node.members].find(
      (part) =>
        hasModifier(part, Kind.AccessorKeyword) ||
        (ts.canHaveDecorators(part) && ts.getDecorators(part) !== undefined),
    );
    if (refused !== undefined) throw heap.refuse("a decorator or an accessor field of a class");
    const scope = createScope(
      outer,
      outer.frame.isStrict ? outer.frame : { ...outer.frame, isStrict: true },
    );
    scope.privateNames = new Map(
      node.members.flatMap((member) =>
        member.name !== undefined && ts.isPrivateIdentifier(member.name)
          ? [
              [
                member.name.text,
                heap.createPrivateName(
                  member.name.text,
                  hasModifier(member, Kind.StaticKeyword) ? undefined : node,
                ),
              ],
            ]
          : [],
      ),
    );
    if (node.name !== undefined) declare(scope, node.name.text, "constant");
    const heritage = node.heritageClauses?.find((clause) => clause.token === Kind.ExtendsKeyword);
    const parent =
      heritage === undefined ? undefined : evaluate(heritage.types[0].expression, scope);
    if (
      heritage !== undefined &&
      parent !== null &&
      !(heap.isObject(parent) && parent.isConstructor)
    ) {
      if (isFromCaller(parent) && parent.className !== "Array") throw heap.createUnread();
      throw heap.createError("TypeError", "Class extends value is not a constructor or null");
    }
    const inherited = heap.isObject(parent) ? heap.get(parent, "prototype") : null;
    const isExtendable =
      !isFromCaller(parent) ||
      heap.test(heap.getUnknown(`${heap.getLabel(parent)} has a prototype`, "hasPrototype"));
    const parentPrototype =
      heritage === undefined || (inherited === undefined && isFromCaller(parent))
        ? heap.getPrototype("Object")
        : inherited;
    if (!isExtendable || (parentPrototype !== null && !heap.isObject(parentPrototype))) {
      throw heap.createError("TypeError", "Class extends value does not have valid prototype");
    }
    const prototype = heap.createObject("Object", parentPrototype);
    const declared = node.members.find(
      (member) => ts.isConstructorDeclaration(member) && member.body !== undefined,
    );
    const isDerived = parent instanceof JsObject;
    const created = heap.createFunction(
      name,
      declared !== undefined && ts.isConstructorDeclaration(declared)
        ? declared.parameters.length
        : 0,
      (_receiver, args, newTarget) => {
        if (newTarget === undefined) {
          throw heap.createError(
            "TypeError",
            `Class constructor ${name} cannot be invoked without 'new'`,
          );
        }
        const parts = getPresent(classes.get(created));
        if (declared === undefined || !ts.isConstructorDeclaration(declared)) {
          const made = isDerived
            ? heap.construct(created.prototype, args, newTarget)
            : createInstance(newTarget);
          initializeFields(parts, made);
          return made;
        }
        const frame: Frame = {
          isStrict: true,
          receiver: isDerived ? undefined : createInstance(newTarget),
          instance: isDerived ? "missing" : "ready",
          callee: created,
          newTarget,
          home: prototype,
          args,
          argumentList: undefined,
          generator: undefined,
          shared: undefined,
        };
        if (!isDerived) initializeFields(parts, frame.receiver);
        const result = runFunction(declared, scope, frame, args);
        if (heap.testObject(result)) return result;
        return getReceiver(createScope(undefined, frame));
      },
      () => [
        prototype,
        ...getPresent(classes.get(created)).methods.flatMap((method) =>
          method.property.kind === "data"
            ? [heap.resolve(method.property.value)]
            : [method.property.get, method.property.set],
        ),
      ],
    );
    created.isConstructor = true;
    created.source = getSourceText(node);
    if (isDerived) created.prototype = parent;
    created.properties.set("prototype", {
      ...createDataProperty(prototype),
      isWritable: false,
      isEnumerable: false,
      isConfigurable: false,
    });
    heap.defineHidden(prototype, "constructor", created);
    const fields: ClassField[] = [];
    const isPrivateMethod = (member: ts.ClassElement) =>
      (ts.isMethodDeclaration(member) || ts.isAccessor(member)) &&
      ts.isPrivateIdentifier(member.name);
    const privateMembers = node.members.filter(
      (member) => ts.isMethodDeclaration(member) || ts.isAccessor(member),
    );
    const getPrivateMethods = (options: { isStatic: boolean }, home: JsObject) =>
      createPrivateMethods(
        privateMembers.filter(
          (member) =>
            hasModifier(member, Kind.StaticKeyword) === options.isStatic && isPrivateMethod(member),
        ),
        scope,
        home,
      );
    const statics: ((inner: Scope) => void)[] = [];
    for (const member of node.members) {
      const isStatic = hasModifier(member, Kind.StaticKeyword);
      if (ts.isMethodDeclaration(member) || ts.isAccessor(member)) {
        if (member.body === undefined || isPrivateMethod(member)) continue;
        defineMember(isStatic ? created : prototype, member, scope, { isEnumerable: false });
      } else if (ts.isPropertyDeclaration(member)) {
        if (hasModifier(member, Kind.DeclareKeyword)) continue;
        const key = ts.isPrivateIdentifier(member.name)
          ? readPrivateName(member.name, scope)
          : readPropertyName(member.name, scope);
        if (!isStatic) fields.push({ key, node: member });
        else {
          statics.push((inner) =>
            defineField(
              created,
              key,
              member.initializer === undefined
                ? undefined
                : evaluateMember(member.initializer, key, inner),
            ),
          );
        }
      } else if (ts.isClassStaticBlockDeclaration(member)) {
        statics.push((inner) => {
          const blockScope = createScope(inner);
          declareVariables(member.body, blockScope);
          declareStatements(member.body.statements, blockScope);
          executeAll(member.body.statements, blockScope);
        });
      }
    }
    classes.set(created, {
      node,
      methods: getPrivateMethods({ isStatic: false }, prototype),
      fields,
      scope,
      home: prototype,
    });
    if (node.name !== undefined) initialize(scope, node.name.text, created);
    for (const method of getPrivateMethods({ isStatic: true }, created)) {
      heap.addPrivate(created, method.name, method.property);
    }
    const staticScope = createScope(scope, createStaticFrame(created, created));
    for (const run of statics) run(staticScope);
    return created;
  };

  const evaluateNamed = (outer: ts.Expression, name: string, scope: Scope): JsValue => {
    const node = skipCasts(outer);
    if (!isUnnamed(node)) return evaluate(node, scope);
    return ts.isClassExpression(node)
      ? createClass(node, name, scope)
      : createFunction(node, scope, { name, home: undefined });
  };

  const evaluateMember = (node: ts.Expression, key: MemberKey, scope: Scope): JsValue => {
    if (!(key instanceof TextKey)) return evaluateNamed(node, getMemberName(key), scope);
    const made = skipCasts(node);
    if (!isUnnamed(made)) return evaluate(node, scope);
    if (ts.isClassExpression(made)) throw heap.refuseValue(UNKNOWN_TEXT);
    const named = createFunction(made, scope, { name: "", home: undefined });
    nameByText(named, key, "");
    return named;
  };

  const takeGiven = <Result>(
    run: RunGenerator,
    take: (value: JsValue) => Result | undefined,
  ): Result | undefined => {
    const count = open.length;
    return heap.handle(() =>
      takeValues(heap, run, (value) => {
        const inner = open.splice(count);
        try {
          return heap.handle(() => take(value));
        } finally {
          open.push(...inner);
        }
      }),
    );
  };

  const findGenerator = (value: JsValue) =>
    value instanceof JsObject ? generators.get(value) : undefined;

  const spread = (node: ts.Expression, scope: Scope) => {
    const source = evaluate(node, scope);
    const run = findGenerator(source);
    if (run === undefined) return [...iterate(heap, source)];
    const values: JsValue[] = [];
    takeGiven(run, (value) => {
      values.push(value);
      return undefined;
    });
    return values;
  };

  const evaluateYield = (node: ts.YieldExpression, scope: Scope) => {
    const give = scope.frame.generator?.give;
    if (give === undefined) throw heap.refuse(node.getText());
    const value = node.expression && evaluate(node.expression, scope);
    if (node.asteriskToken === undefined) {
      give(value);
      return undefined;
    }
    const run = findGenerator(value);
    if (run === undefined) return delegate(heap, value, give);
    let left: Left | undefined;
    const result = run((inner) => {
      try {
        give(inner);
      } catch (error) {
        if (error instanceof Left) left = error;
        throw error;
      }
    });
    if (left !== undefined) throw left;
    return result;
  };

  const evaluateArguments = (
    nodes: readonly ts.Expression[] | undefined,
    scope: Scope,
  ): JsValue[] =>
    (nodes ?? []).flatMap((node) =>
      ts.isSpreadElement(node) ? spread(node.expression, scope) : [evaluate(node, scope)],
    );

  const equalsLoosely = (left: JsValue, right: JsValue): JsValue => {
    for (const value of [left, right]) if (isUnknown(value)) heap.requireDescribed(value);
    if (isNullish(left) || isNullish(right)) return isNullish(left) && isNullish(right);
    if (heap.testObject(left) && heap.testObject(right)) return heap.equals(left, right);
    const leftPrimitive = heap.toPrimitive(left, "default");
    const rightPrimitive = heap.toPrimitive(right, "default");
    const operands = [leftPrimitive, rightPrimitive];
    const isUndescribed = (value: JsValue) => isOpaque(value) && !isUnknown(value);
    const isAnyPair = operands.every(isUndescribed);
    if (isAnyPair && isTruthy(heap.equalsStrictly(left, right))) return true;
    if (isAnyPair || operands.some(isUnknown)) {
      for (const value of operands) {
        if (isUndescribed(value) && heap.testObject(value)) {
          heap.runHiddenCode("what a conversion throws");
        }
      }
      return heap.createUnknown("boolean");
    }
    const getType = (value: JsValue) => (value instanceof Symbolic ? value.type : typeof value);
    if (getType(leftPrimitive) !== getType(rightPrimitive)) {
      const first = heap.toConcrete(leftPrimitive);
      const second = heap.toConcrete(rightPrimitive);
      if (COERCED.has(typeof first) && COERCED.has(typeof second)) {
        return Number(first) === Number(second);
      }
      throw heap.refuseValue("== of values of two types: compare them with ===");
    }
    return heap.equalsStrictly(leftPrimitive, rightPrimitive);
  };

  const applyBinary = (kind: ts.SyntaxKind, left: JsValue, right: JsValue): JsValue => {
    if (kind === Kind.EqualsEqualsEqualsToken) return heap.equalsStrictly(left, right);
    if (kind === Kind.ExclamationEqualsEqualsToken) {
      return negate(heap.equalsStrictly(left, right));
    }
    if (kind === Kind.EqualsEqualsToken) return equalsLoosely(left, right);
    if (kind === Kind.ExclamationEqualsToken) return negate(equalsLoosely(left, right));
    if (kind === Kind.InKeyword) {
      const holder = heap.toUnderlying(right);
      if (holder instanceof JsObject) return heap.has(holder, heap.toKey(left));
      if (isOpaque(right)) {
        if (heap.unread !== undefined) throw new Pending();
        if (heap.testObject(right)) {
          heap.toKey(left);
          heap.runHiddenCode("what an in throws");
          return heap.test(heap.createUnknown("boolean"));
        }
      }
      throw heap.createError("TypeError", "Cannot use 'in' operator to search in a primitive");
    }
    if (kind === Kind.InstanceOfKeyword) {
      if (isOpaque(left)) {
        if (heap.unread !== undefined) throw new Pending();
        return heap.testInstance(left, right);
      }
      if (isMaybeProxy(left)) return heap.testInstance(left, right);
      const method = heap.get(right, Symbol.hasInstance);
      return isTruthy(heap.call(method, right, [left]));
    }
    const hint = kind === Kind.PlusToken ? "default" : "number";
    const first = heap.toPrimitive(left, hint);
    const second = heap.toPrimitive(right, hint);
    const relation = RELATIONS.get(kind);
    if (typeof first === "symbol" || typeof second === "symbol") {
      throw heap.createError("TypeError", "Cannot convert a Symbol value to a number");
    }
    const isJoining = kind === Kind.PlusToken && (heap.isText(first) || heap.isText(second));
    if (relation === undefined && !isJoining && heap.testBigInts(first, second)) {
      if (kind === Kind.GreaterThanGreaterThanGreaterThanToken) {
        throw heap.createError("TypeError", "BigInts have no unsigned right shift, use >> instead");
      }
      const limit = BIGINT_LIMITS.get(kind);
      const isThrowing =
        limit !== undefined &&
        isMaybeOverLimit(kind, second) &&
        heap.test(heap.createUnknown("boolean"));
      if (isThrowing) throw heap.createError("RangeError", limit);
      return heap.createBigInt();
    }
    if (
      relation === undefined &&
      !isJoining &&
      (typeof first === "bigint" || typeof second === "bigint")
    ) {
      if (typeof first !== "bigint" || typeof second !== "bigint") {
        throw heap.createError("TypeError", "Cannot mix BigInt and other types");
      }
      return applyBigInt(kind, first, second);
    }
    if (relation !== undefined) {
      const known =
        compareNatural(relation, first, second) ??
        compareNatural(MIRRORED[relation], second, first);
      if (known !== undefined) return known;
    }
    if (isPrimitive(first) && isPrimitive(second)) {
      if (kind === Kind.PlusToken) {
        return typeof first === "string" || typeof second === "string"
          ? heap.toText(first) + heap.toText(second)
          : Number(first) + Number(second);
      }
      if (relation !== undefined) return compare(relation, first, second);
      return getPresent(NUMERIC.get(kind))(Number(first), Number(second));
    }
    if (
      relation !== undefined &&
      [first, second].every(heap.isText) &&
      ![first, second].some(isUnknown)
    ) {
      const isSwapped = relation === ">" || relation === "<=";
      const isBelow = isSwapped ? heap.isTextBelow(second, first) : heap.isTextBelow(first, second);
      return isBelow !== relation.endsWith("=");
    }
    const mask = typeof first === "number" ? first : second;
    if (
      kind === Kind.AmpersandToken &&
      typeof mask === "number" &&
      mask > 0 &&
      mask < 2 ** 31 &&
      Number.isInteger(Math.log2(mask + 1)) &&
      !isUnknown(first) &&
      !isUnknown(second)
    ) {
      const size = mask + 1;
      const remainder = getArithmetic("%", mask === first ? second : first, size, heap.node);
      return getArithmetic("%", getArithmetic("+", remainder, size, heap.node), size, heap.node);
    }
    if (isJoining) return heap.joinTexts(first, second);
    const operator = OPERATORS.get(kind);
    if (relation === undefined && (isUnknown(first) || isUnknown(second))) {
      for (const value of [first, second]) heap.requireDescribed(value);
      return heap.createUnknown("number");
    }
    if (kind === Kind.PlusToken && (heap.isText(first) || heap.isText(second))) {
      return heap.joinTexts(first, second);
    }
    if (
      ((heap.isText(first) || heap.isText(second)) && !isUnknown(first) && !isUnknown(second)) ||
      (operator === undefined && relation === undefined)
    ) {
      return applyConcrete(kind, first, second, "text that depends on the state");
    }
    const symbol = ts.tokenToString(kind);
    if (relation !== undefined) {
      const scaled = scaleUp(first, second);
      if (scaled !== undefined) return getRelation(relation, scaled[0], scaled[1], heap.node);
      const isFormula =
        isUnknown(first) ||
        isUnknown(second) ||
        [first, second].every(
          (value) => isFormulaNumber(value) || value === Infinity || value === -Infinity,
        );
      return isFormula
        ? getRelation(relation, first, second, heap.node)
        : applyConcrete(kind, first, second, `${symbol} of a number that may not be an integer`);
    }
    if (operator === undefined) throw heap.refuse(symbol ?? "an operator");
    if (operator === "/" && second instanceof Symbolic && isPrimitive(first)) {
      return divideBySymbolic(Number(first), realm.toNumber(second));
    }
    if (!isFormulaNumber(first) || !isFormulaNumber(second)) {
      return applyConcrete(kind, first, second, `${symbol} of a number that may not be an integer`);
    }
    if (operator === "/" || operator === "%") {
      if (typeof second !== "number") {
        const what = `${symbol} by a number that the state or a parameter gives`;
        return applyConcrete(kind, first, second, what);
      }
      if (second === 0) {
        if (operator === "%" || !isTruthy(first)) return NaN;
        return heap.test(getRelation(">", first, 0, heap.node)) ? Infinity : -Infinity;
      }
    }
    return getArithmetic(operator, first, second, heap.node);
  };

  const applyBigInt = (kind: ts.SyntaxKind, left: bigint, right: bigint) => {
    if (kind === Kind.PlusToken) return left + right;
    const run = BIGINT.get(kind);
    if (run === undefined)
      throw heap.createError("TypeError", "BigInts have no unsigned right shift");
    try {
      return run(left, right);
    } catch {
      // HACK: V8 throws here only for a BigInt division by zero
      throw heap.createError("RangeError", "Division by zero");
    }
  };

  const applyConcrete = (kind: ts.SyntaxKind, left: JsValue, right: JsValue, what: string) =>
    applyBinary(kind, heap.toConcrete(left, what), heap.toConcrete(right, what));

  const divideBySymbolic = (dividend: number, divisor: JsValue): JsValue => {
    if (isTruthy(divisor)) {
      const term = getIntegerTerm(dividend);
      if (term === undefined) throw heap.refuseValue(`a division of ${dividend}`);
      return new Quotient(term, getPresent(getIntegerTerm(divisor)));
    }
    return dividend / (heap.isNegativeZero(divisor) ? -0 : 0);
  };

  const compare = (relation: Relation, left: JsValue, right: JsValue) => {
    const isPlain = typeof left === "string" && typeof right === "string";
    const first = isPlain || typeof left === "bigint" ? left : Number(left);
    const second = isPlain || typeof right === "bigint" ? right : Number(right);
    return relation === "<"
      ? first < second
      : relation === "<="
        ? first <= second
        : relation === ">"
          ? first > second
          : first >= second;
  };

  const compareNatural = (relation: Relation, natural: JsValue, bound: JsValue) => {
    if (!heap.isNatural(natural) || !(typeof bound === "number" || typeof bound === "bigint")) {
      return undefined;
    }
    const isBelow = relation === ">=" || relation === "<" ? bound <= 0 : bound < 0;
    return isBelow ? relation === ">=" || relation === ">" : undefined;
  };

  const readKey = (
    node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    scope: Scope,
  ): JsValue | PrivateName => {
    if (ts.isElementAccessExpression(node)) return evaluate(node.argumentExpression, scope);
    return ts.isPrivateIdentifier(node.name) ? readPrivateName(node.name, scope) : node.name.text;
  };

  const getHostResult = (callee: Reference, args: readonly JsValue[]) => {
    const host = callee.value instanceof JsObject ? callee.value.host : undefined;
    const given = args[0];
    if (host === undefined || args.length !== 1) return undefined;
    if (host === structuredClone) {
      return typeof given === "symbol" || given instanceof JsObject || isOpaque(given)
        ? undefined
        : { value: given };
    }
    if (host !== String.prototype.localeCompare) return undefined;
    const isComparable = [callee.receiver, given].every(
      (text) => typeof text === "string" && /^[a-z]+$/i.test(text),
    );
    if (!isComparable) return undefined;
    if (callee.receiver === given) return { value: 0 };
    return { value: heap.test(heap.createUnknown("boolean")) ? 1 : -1 };
  };

  const evaluateLink = (node: ts.Expression, scope: Scope): Reference | undefined => {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      if (node.expression.kind === Kind.SuperKeyword) {
        const receiver = getReceiver(scope);
        const parent = getPresent(scope.frame.home).prototype;
        const key = readKey(node, scope);
        if (key instanceof PrivateName) throw heap.refuse(node.getText());
        return { value: heap.getWithReceiver(parent, heap.toKey(key), receiver), receiver };
      }
      if (
        ts.isMetaProperty(node.expression) &&
        node.expression.keywordToken === Kind.ImportKeyword &&
        ts.isPropertyAccessExpression(node) &&
        !IMPORT_META.includes(node.name.text)
      ) {
        return { value: undefined, receiver: undefined };
      }
      const object = evaluateLink(node.expression, scope);
      if (object === undefined) return undefined;
      if (node.questionDotToken !== undefined && isNullish(object.value)) return undefined;
      if (
        ts.isElementAccessExpression(node) &&
        object.value instanceof JsObject &&
        object.value.base !== undefined
      ) {
        const index = evaluate(node.argumentExpression, scope);
        heap.node = node;
        if (index instanceof Symbolic && index.type === "number") {
          return { value: heap.readElement(object.value, index), receiver: object.value };
        }
        return { value: read(object.value, index), receiver: object.value };
      }
      const key = readKey(node, scope);
      heap.node = node;
      settleField(node, object.value, key, scope, "read");
      return { value: read(object.value, key), receiver: object.value };
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === Kind.SuperKeyword) {
        return { value: constructSuper(node, scope), receiver: undefined };
      }
      let callee: Reference | undefined;
      try {
        callee = evaluateLink(node.expression, scope);
      } catch (error) {
        return { value: skipCall(node, scope, error), receiver: undefined };
      }
      if (callee === undefined) return undefined;
      if (node.questionDotToken !== undefined && isNullish(callee.value)) return undefined;
      const args = evaluateArguments(node.arguments, scope);
      heap.node = node;
      const isUsed =
        !ts.isExpressionStatement(getOutermostCast(node).parent) ||
        node.arguments.some(isRunningCode);
      const found = isUsed ? getHostResult(callee, args) : undefined;
      if (
        callee.value instanceof JsObject &&
        isGenerator(callee.value.code) &&
        isIteratedCall(node)
      )
        iterated = callee.value;
      return {
        value: found === undefined ? heap.call(callee.value, callee.receiver, args) : found.value,
        receiver: undefined,
      };
    }
    if (ts.isNonNullExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      return evaluateLink(node.expression, scope);
    }
    if (ts.isParenthesizedExpression(node)) {
      return evaluateLink(node.expression, scope) ?? { value: undefined, receiver: undefined };
    }
    return { value: evaluate(node, scope), receiver: undefined };
  };

  const constructSuper = (node: ts.CallExpression, scope: Scope) => {
    const frame = scope.frame;
    const callee = getPresent(frame.callee);
    const args = evaluateArguments(node.arguments, scope);
    heap.node = node;
    const made = heap.construct(callee.prototype, args, frame.newTarget);
    if (frame.instance !== "missing") {
      throw heap.createError("ReferenceError", "Super constructor may only be called once");
    }
    frame.receiver = made;
    frame.instance = "filling";
    initializeFields(getPresent(classes.get(callee)), made);
    frame.instance = "ready";
    return made;
  };

  const update = (
    node: ts.Expression,
    scope: Scope,
    change: (value: JsValue) => { value: JsValue } | undefined,
  ) => {
    const target = skipCasts(node);
    if (ts.isIdentifier(target)) {
      const written = change(readName(target, scope));
      if (written !== undefined) writeName(target, written.value, scope);
      return;
    }
    if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
      const object = evaluate(target.expression, scope);
      const key = readKey(target, scope);
      heap.node = target;
      settleField(target, object, key, scope, "read");
      const written = change(read(object, key));
      // V8 converts the key to text again for the write.
      if (written !== undefined) write(object, key, written.value, scope);
      return;
    }
    throw heap.refuse(`a write to ${target.getText()}`);
  };

  const resolveMember = (node: ts.Node, scope: Scope): Assign | undefined => {
    if (ts.isIdentifier(node)) return undefined;
    const written =
      ts.isBinaryExpression(node) && node.operatorToken.kind === Kind.EqualsToken
        ? node.left
        : node;
    const target = ts.isExpression(written) ? skipCasts(written) : written;
    if (!ts.isPropertyAccessExpression(target) && !ts.isElementAccessExpression(target)) {
      return undefined;
    }
    const object = evaluate(target.expression, scope);
    const key = readKey(target, scope);
    return (value) => {
      heap.node = target;
      settleField(target, object, key, scope, "write");
      write(object, key, value, scope);
    };
  };

  const evaluateAssignment = (node: ts.BinaryExpression, scope: Scope): JsValue => {
    const target = skipCasts(node.left);
    if (ts.isArrayLiteralExpression(target) || ts.isObjectLiteralExpression(target)) {
      const value = evaluate(node.right, scope);
      destructure(target, value, scope, "write");
      return value;
    }
    if (ts.isIdentifier(target)) {
      const value = ts.isIdentifier(node.left)
        ? evaluateNamed(node.right, target.text, scope)
        : evaluate(node.right, scope);
      heap.node = node;
      writeName(target, value, scope);
      return value;
    }
    if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
      const object = evaluate(target.expression, scope);
      const key = readKey(target, scope);
      const value = evaluate(node.right, scope);
      heap.node = node;
      settleField(target, object, key, scope, "write");
      write(object, key, value, scope);
      return value;
    }
    throw heap.refuse(`a write to ${target.getText()}`);
  };

  const evaluateLogical = (kind: ts.SyntaxKind, left: JsValue, getRight: () => JsValue): JsValue =>
    kind === Kind.QuestionQuestionToken
      ? isNullish(left)
        ? getRight()
        : left
      : isTruthy(left) === (kind === Kind.AmpersandAmpersandToken)
        ? getRight()
        : left instanceof Symbolic && left.type === "boolean"
          ? kind === Kind.BarBarToken
          : left;

  const isLogical = (kind: ts.SyntaxKind) =>
    kind === Kind.AmpersandAmpersandToken ||
    kind === Kind.BarBarToken ||
    kind === Kind.QuestionQuestionToken;

  const isResultOfBuiltin = (operand: ts.Expression, scope: Scope) => {
    const call = skipCasts(operand);
    return ts.isCallExpression(call) && isGlobalRead(call.expression, scope);
  };

  const readOperand = (
    value: JsValue,
    other: JsValue,
    operand: ts.Expression,
    node: ts.BinaryExpression,
    scope: Scope,
  ): JsValue => {
    const kind = node.operatorToken.kind;
    const isRelation = RELATIONS.has(kind);
    const isConverting = isRelation || kind === Kind.PlusToken || NUMERIC.has(kind);
    if (!isConverting || !isOpaque(value) || !isUnknown(value)) return value;
    try {
      if (isResultOfBuiltin(operand, scope)) heap.requireDescribed(value);
      return heap.toPrimitive(value, "number");
    } catch (error) {
      if (!isRelation && (isOpaque(other) || typeof other === "bigint")) throw error;
      skipExpression(node, scope, error, [value]);
      const isText =
        kind === Kind.PlusToken && (heap.isText(other) || heap.test(heap.createUnknown("boolean")));
      return heap.createUnknown(isText ? "string" : "number");
    }
  };

  const evaluateBinary = (node: ts.BinaryExpression, scope: Scope): JsValue => {
    const kind = node.operatorToken.kind;
    if (kind === Kind.EqualsToken) return evaluateAssignment(node, scope);
    if (kind === Kind.CommaToken) {
      evaluate(node.left, scope);
      return evaluate(node.right, scope);
    }
    if (isLogical(kind)) {
      return evaluateLogical(kind, evaluate(node.left, scope), () => evaluate(node.right, scope));
    }
    const compound = COMPOUND.get(kind);
    if (kind === Kind.InKeyword && ts.isPrivateIdentifier(node.left)) {
      const object = heap.toUnderlying(evaluate(node.right, scope));
      heap.requireRead(object);
      if (isOpaque(object) && object !== heap.pending) {
        if (heap.testObject(object)) return heap.createUnknown("boolean");
      } else if (heap.isObject(object)) {
        return heap.hasPrivate(object, readPrivateName(node.left, scope));
      }
      throw heap.createError("TypeError", "Cannot use 'in' operator to search in a primitive");
    }
    if (compound === undefined) {
      const left = evaluate(node.left, scope);
      const right = evaluate(node.right, scope);
      heap.node = node;
      const first = readOperand(left, right, node.left, node, scope);
      return applyBinary(kind, first, readOperand(right, first, node.right, node, scope));
    }
    let result: JsValue = undefined;
    update(node.left, scope, (value) => {
      if (!isLogical(compound)) {
        const right = evaluate(node.right, scope);
        heap.node = node;
        result = applyBinary(compound, value, right);
        return { value: result };
      }
      let isWritten = false;
      result = evaluateLogical(compound, value, () => {
        isWritten = true;
        return ts.isIdentifier(node.left)
          ? evaluateNamed(node.right, node.left.text, scope)
          : evaluate(node.right, scope);
      });
      return isWritten ? { value: result } : undefined;
    });
    return result;
  };

  const evaluateUnary = (
    node: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    scope: Scope,
  ): JsValue => {
    const operator = node.operator;
    if (operator === Kind.PlusPlusToken || operator === Kind.MinusMinusToken) {
      let before: JsValue = undefined;
      let after: JsValue = undefined;
      update(node.operand, scope, (given) => {
        const value = heap.toPrimitive(given, "number");
        if (heap.testBigInts(value)) {
          before = heap.createBigInt();
          after = heap.createBigInt();
          return { value: after };
        }
        before = typeof value === "bigint" ? value : applyBinary(Kind.MinusToken, value, 0);
        after = applyBinary(
          operator === Kind.PlusPlusToken ? Kind.PlusToken : Kind.MinusToken,
          before,
          typeof value === "bigint" ? 1n : 1,
        );
        return { value: after };
      });
      return ts.isPrefixUnaryExpression(node) ? after : before;
    }
    const value = evaluate(node.operand, scope);
    heap.node = node;
    if (operator === Kind.ExclamationToken) return negate(heap.readTruth(value));
    const primitive = heap.toPrimitive(value, "number");
    if (typeof primitive === "symbol") {
      throw heap.createError("TypeError", "Cannot convert a Symbol value to a number");
    }
    if (operator !== Kind.PlusToken && heap.testBigInts(primitive)) return heap.createBigInt();
    heap.requireDescribed(primitive);
    if (!isPrimitive(primitive)) {
      if (operator === Kind.TildeToken) {
        return isUnknown(primitive)
          ? heap.createUnknown("number")
          : ~Number(heap.toConcrete(primitive));
      }
      return operator === Kind.PlusToken
        ? realm.toNumber(primitive)
        : applyBinary(Kind.AsteriskToken, realm.toNumber(primitive), -1);
    }
    if (typeof primitive === "bigint") {
      if (operator === Kind.TildeToken) return ~primitive;
      if (operator === Kind.MinusToken) return -primitive;
      throw heap.createError("TypeError", "Cannot convert a BigInt value to a number");
    }
    return operator === Kind.TildeToken
      ? ~Number(primitive)
      : operator === Kind.PlusToken
        ? Number(primitive)
        : -Number(primitive);
  };

  const evaluateTypeOf = (node: ts.TypeOfExpression, scope: Scope): JsValue => {
    const operand = skipCasts(node.expression);
    heap.node = node;
    return ts.isIdentifier(operand) &&
      find(scope, operand.text) === undefined &&
      !heap.has(globals, operand.text) &&
      !(operand.text === "arguments" && scope.frame.args !== undefined)
      ? "undefined"
      : heap.readTypeName(evaluate(operand, scope));
  };

  const evaluateObject = (node: ts.ObjectLiteralExpression, scope: Scope) => {
    const object = heap.createPlain();
    const put = (key: Key, value: JsValue) =>
      heap.setMember(object, key, createDataProperty(value));
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        const source = evaluate(property.expression, scope);
        if (heap.isText(source)) {
          const text = heap.toText(source);
          for (let index = 0; index < text.length; index++) {
            object.properties.set(String(index), createDataProperty(text[index]));
          }
        }
        heap.copyUnknownKeys(object, source);
        if (!(source instanceof JsObject)) continue;
        for (const key of heap.listAddedKeys(source) ?? heap.getCopiedKeys(source)) {
          if (heap.getOwn(source, key)?.isEnumerable === true) put(key, heap.get(source, key));
        }
      } else if (ts.isShorthandPropertyAssignment(property)) {
        put(property.name.text, readName(property.name, scope));
      } else if (ts.isPropertyAssignment(property)) {
        const isComputed = ts.isComputedPropertyName(property.name);
        const key = readPropertyName(property.name, scope);
        if (key === "__proto__" && !isComputed) {
          const value = evaluate(property.initializer, scope);
          if (value === null || heap.isObject(value)) object.prototype = value;
          continue;
        }
        put(key, evaluateMember(property.initializer, key, scope));
      } else defineMember(object, property, scope, { isEnumerable: true });
    }
    object.isExit = isInHelper(node) && object.properties.has("ok");
    heap.keep(object);
    return object;
  };

  const evaluateArray = (node: ts.ArrayLiteralExpression, scope: Scope) => {
    const holes: number[] = [];
    const elements: JsValue[] = [];
    for (const element of node.elements) {
      if (ts.isOmittedExpression(element)) {
        holes.push(elements.length);
        elements.push(undefined);
      } else elements.push(...evaluateArguments([element], scope));
    }
    const array = heap.createArray(elements);
    for (const hole of holes) array.properties.delete(String(hole));
    return array;
  };

  const templates = new Map<ts.Node, JsObject>();

  const getTemplate = (node: ts.TemplateLiteral) => {
    const known = templates.get(node);
    if (known !== undefined) return known;
    const parts = ts.isTemplateExpression(node)
      ? [node.head, ...node.templateSpans.map((span) => span.literal)]
      : [node];
    const strings = heap.createArray(parts.map((part) => part.text));
    const raw = parts.map((part) =>
      part
        .getText()
        .replace(/^[`}]|(?:`|\$\{)$/g, "")
        .replace(/\r\n?/g, "\n"),
    );
    heap.defineHidden(strings, "raw", heap.freeze(heap.createArray(raw)));
    heap.freeze(strings);
    templates.set(node, strings);
    return strings;
  };

  const evaluateTagged = (node: ts.TaggedTemplateExpression, scope: Scope) => {
    let tag: Reference | undefined;
    try {
      tag = evaluateLink(node.tag, scope);
    } catch (error) {
      return skipCall(node, scope, error);
    }
    const values = evaluateArguments(listArguments(node), scope);
    heap.node = node;
    return heap.call(tag?.value, tag?.receiver, [getTemplate(node.template), ...values]);
  };

  const isPartOfText = (value: JsValue, key: Key) => {
    if (key instanceof TextKey) throw heap.refuseValue(UNKNOWN_TEXT);
    if (typeof value === "string") return Object.hasOwn(Object(value), key);
    const isPart = key === "length" || (typeof key === "string" && isNumericKey(key));
    if (!isPart || heap.readTypeName(value) !== "string") return false;
    return key === "length" || heap.test(heap.createUnknown("boolean"));
  };

  const evaluateDelete = (node: ts.DeleteExpression, scope: Scope): JsValue => {
    const target = skipCasts(node.expression);
    if (!ts.isPropertyAccessExpression(target) && !ts.isElementAccessExpression(target)) {
      throw heap.refuse(`delete ${target.getText()}`);
    }
    const given = evaluate(target.expression, scope);
    const key = readKey(target, scope);
    if (key instanceof PrivateName) throw heap.refuse(node.getText());
    heap.node = node;
    const object = heap.toUnderlying(given);
    if (object === given) heap.getObject(object);
    const name = heap.toKey(key);
    const isRemoved =
      object instanceof JsObject ? heap.remove(object, name) : !isPartOfText(object, name);
    if (!isRemoved && scope.frame.isStrict) {
      throw heap.createError("TypeError", `Cannot delete property '${String(name)}'`);
    }
    return isRemoved;
  };

  const evaluateSpan = (part: ts.Expression, scope: Scope): JsValue => {
    const value = evaluate(part, scope);
    try {
      return heap.toPrimitive(value, "string");
    } catch (error) {
      if (!isUnknown(value)) throw error;
      skipExpression(part, scope, error, [value]);
      return heap.createUnknown("string");
    }
  };

  const evaluate = (outer: ts.Expression, scope: Scope): JsValue => {
    const node = skipCasts(outer);
    heap.node = node;
    if (ts.isIdentifier(node)) return readName(node, scope);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (ts.isBigIntLiteral(node)) return BigInt(node.text.slice(0, -1));
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isCallExpression(node)
    ) {
      return evaluateLink(node, scope)?.value;
    }
    if (ts.isBinaryExpression(node)) return evaluateBinary(node, scope);
    if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
      return evaluateUnary(node, scope);
    }
    if (ts.isConditionalExpression(node)) {
      return isTaken(node.condition, scope)
        ? evaluate(node.whenTrue, scope)
        : evaluate(node.whenFalse, scope);
    }
    if (ts.isArrowFunction(node)) {
      return createFunction(node, scope, { name: "", home: undefined });
    }
    if (ts.isFunctionExpression(node)) {
      if (node.name === undefined) {
        return createFunction(node, scope, { name: "", home: undefined });
      }
      const inner = createScope(scope);
      const name = node.name.text;
      declare(inner, name, "name");
      const created = createFunction(node, inner, { name, home: undefined });
      initialize(inner, name, created);
      return created;
    }
    if (ts.isClassExpression(node)) return createClass(node, node.name?.text ?? "", scope);
    if (ts.isObjectLiteralExpression(node)) return evaluateObject(node, scope);
    if (ts.isArrayLiteralExpression(node)) {
      return evaluateArray(node, scope);
    }
    if (ts.isYieldExpression(node)) return evaluateYield(node, scope);
    if (ts.isTaggedTemplateExpression(node)) return evaluateTagged(node, scope);
    if (ts.isTemplateExpression(node)) {
      return node.templateSpans.reduce<JsValue>((text, span) => {
        const value = evaluateSpan(span.expression, scope);
        heap.node = span.expression;
        return heap.joinTexts(heap.joinTexts(text, value), span.literal.text);
      }, node.head.text);
    }
    if (ts.isNewExpression(node)) {
      let callee: JsValue;
      try {
        callee = evaluate(node.expression, scope);
      } catch (error) {
        return skipCall(node, scope, error);
      }
      const args = evaluateArguments(node.arguments, scope);
      heap.node = node;
      return heap.construct(callee, args);
    }
    if (ts.isTypeOfExpression(node)) return evaluateTypeOf(node, scope);
    if (ts.isVoidExpression(node)) {
      evaluate(node.expression, scope);
      return undefined;
    }
    if (ts.isDeleteExpression(node)) return evaluateDelete(node, scope);
    if (ts.isRegularExpressionLiteral(node)) {
      const end = node.text.lastIndexOf("/");
      return realm.createPattern(node.text.slice(1, end), node.text.slice(end + 1));
    }
    if (ts.isMetaProperty(node) && node.keywordToken === Kind.NewKeyword) {
      return scope.frame.newTarget;
    }
    if (node.kind === Kind.TrueKeyword) return true;
    if (node.kind === Kind.FalseKeyword) return false;
    if (node.kind === Kind.NullKeyword) return null;
    if (node.kind === Kind.ThisKeyword) return getReceiver(scope);
    throw heap.refuse(node.getText());
  };

  const isOwnExit = (completion: Completion, labels: readonly string[]) =>
    completion.kind !== "return" &&
    (completion.label === undefined || labels.includes(completion.label));

  const runLoop = (
    runBody: (scope: Scope) => Completion | undefined,
    labels: readonly string[],
    getScope: () => Scope | undefined,
  ): Completion | undefined => {
    for (;;) {
      const scope = getScope();
      if (scope === undefined) return undefined;
      const completion = runBody(scope);
      if (completion === undefined) continue;
      if (!isOwnExit(completion, labels)) return completion;
      if (completion.kind === "break") return undefined;
    }
  };

  const listLocals = (scope: Scope) => {
    const locals = new Map<string, Binding>();
    for (
      let inner: Scope | undefined = scope;
      inner !== undefined && !heap.isOld(inner);
      inner = inner.parent
    ) {
      for (const [name, binding] of inner.bindings) {
        if (!locals.has(name) && binding.isInitialized) locals.set(name, binding);
      }
    }
    return locals;
  };

  const createLocals = (scope: Scope) =>
    heap.createPlain([...listLocals(scope)].map((local) => [local[0], local[1].value]));

  const findLoopRule = (node: ts.Node, scope: Scope) =>
    loopRules.find === undefined ? undefined : loopRules.find(node, () => createLocals(scope));

  const runTurn = (
    rule: LoopRule,
    scope: Scope,
    node: ts.IterationStatement,
    labels: readonly string[],
    parts: { isTestedFirst: boolean; isGoing: () => boolean; step: () => void },
  ): Completion | undefined => {
    rule.begin([...listLocals(scope).values()]);
    if (parts.isTestedFirst && !parts.isGoing()) return undefined;
    const completion = execute(node.statement, createScope(scope));
    if (completion !== undefined) {
      if (!isOwnExit(completion, labels)) return completion;
      if (completion.kind === "break") return undefined;
    }
    parts.step();
    if (!parts.isTestedFirst && !parts.isGoing()) return undefined;
    return rule.finish();
  };

  const executeFor = (node: ts.ForStatement, outer: Scope, labels: readonly string[]) => {
    const initializer = node.initializer;
    let scope = createScope(outer);
    if (initializer !== undefined) {
      if (ts.isVariableDeclarationList(initializer)) {
        if (isLexical(initializer)) declareList(initializer, scope);
        executeList(initializer, scope);
      } else evaluate(initializer, scope);
    }
    const rule = findLoopRule(node, scope);
    if (rule !== undefined) {
      const turn = scope;
      return runTurn(rule, turn, node, labels, {
        isTestedFirst: true,
        isGoing: () => node.condition === undefined || isTruthy(evaluate(node.condition, turn)),
        step: () => {
          if (node.incrementor !== undefined) evaluate(node.incrementor, turn);
        },
      });
    }
    let isFirst = true;
    return runLoop(
      (turn) => execute(node.statement, turn),
      labels,
      () => {
        const next = createScope(outer);
        for (const binding of scope.bindings.values()) {
          declare(next, binding.name, binding.kind);
          initialize(next, binding.name, binding.value);
        }
        scope = next;
        if (!isFirst && node.incrementor !== undefined) evaluate(node.incrementor, scope);
        isFirst = false;
        return node.condition === undefined || isTruthy(evaluate(node.condition, scope))
          ? scope
          : undefined;
      },
    );
  };

  const getLoopKeys = (value: JsValue) => {
    const keys = new Set<Key>(heap.isText(value) ? Object.keys(heap.toText(value)) : []);
    const hidden = new Set<Key>();
    let object = heap.isObject(value) ? value : null;
    while (object !== null) {
      heap.requireListed(object);
      if (object.host !== undefined && Object.keys(object.host).length > 0) {
        throw heap.refuse("the keys of one of JavaScript's own objects");
      }
      for (const key of object.host === undefined ? heap.getKeys(object) : getOrderedKeys(object)) {
        if (typeof key === "symbol" || keys.has(key) || hidden.has(key)) continue;
        const isEnumerable = heap.getOwn(object, key)?.isEnumerable === true;
        const isShadowed =
          isEnumerable &&
          object !== value &&
          [...keys, ...hidden].some((own) => heap.isSameMember(own, key));
        if (isEnumerable && !isShadowed) keys.add(key);
        else hidden.add(key);
      }
      object = heap.getPrototypeOf(object);
    }
    return keys.values().map(getKeyValue);
  };

  const executeForEach = (
    node: ts.ForInStatement | ts.ForOfStatement,
    outer: Scope,
    labels: readonly string[],
  ) => {
    if (ts.isForOfStatement(node) && node.awaitModifier !== undefined) {
      throw heap.refuse("for await");
    }
    const source = evaluate(node.expression, outer);
    const initializer = node.initializer;
    const bound =
      ts.isVariableDeclarationList(initializer) && isUsingList(initializer)
        ? initializer.declarations[0].name
        : undefined;
    const runBody = (scope: Scope) =>
      bound !== undefined && ts.isIdentifier(bound)
        ? disposeAfter(readName(bound, scope), () => execute(node.statement, scope))
        : execute(node.statement, scope);
    const createTurn = (value: JsValue) => {
      const scope = createScope(outer);
      if (ts.isVariableDeclarationList(initializer)) {
        if (isLexical(initializer)) declareList(initializer, scope);
        const name = initializer.declarations[0].name;
        const kind = isLexical(initializer) ? "initialize" : "write";
        assignPart(name, undefined, value, scope, kind);
      } else {
        const assign = resolveMember(initializer, scope);
        assignPart(initializer, undefined, value, scope, "write", assign);
      }
      return scope;
    };
    const run = findGenerator(source);
    if (run !== undefined) {
      const completion = takeGiven(run, (value) => {
        const done = runBody(createTurn(value));
        return done?.kind === "continue" && isOwnExit(done, labels) ? undefined : done;
      });
      return completion !== undefined && isOwnExit(completion, labels) ? undefined : completion;
    }
    const values: Iterator<JsValue, unknown> = ts.isForInStatement(node)
      ? getLoopKeys(source)
      : iterate(heap, source);
    return closeAfter(values, () =>
      heap.handle(() =>
        runLoop(runBody, labels, () => {
          const next = values.next();
          return next.done === true ? undefined : createTurn(next.value);
        }),
      ),
    );
  };

  const readDeclared = (declaration: ts.VariableDeclaration, scope: Scope) => {
    const initializer = declaration.initializer;
    const name = declaration.name;
    const value =
      initializer === undefined
        ? undefined
        : ts.isIdentifier(name)
          ? evaluateNamed(initializer, name.text, scope)
          : evaluate(initializer, scope);
    heap.node = declaration;
    return value;
  };

  const executeList = (list: ts.VariableDeclarationList, scope: Scope) => {
    if ((list.flags & ts.NodeFlags.Using) !== 0) {
      throw heap.refuseValue("a using declaration");
    }
    for (const declaration of list.declarations) {
      if (declaration.initializer === undefined && !isLexical(list)) continue;
      const value = readDeclared(declaration, scope);
      const kind = isLexical(list) ? "initialize" : "write";
      assignPart(declaration.name, undefined, value, scope, kind);
    }
  };

  const executeSwitch = (node: ts.SwitchStatement, outer: Scope, labels: readonly string[]) => {
    const value = evaluate(node.expression, outer);
    const scope = createScope(outer);
    const clauses = node.caseBlock.clauses;
    declareStatements(
      clauses.flatMap((clause) => [...clause.statements]),
      scope,
    );
    const matched = clauses.findIndex(
      (clause) =>
        ts.isCaseClause(clause) &&
        heap.test(heap.equalsStrictly(value, evaluate(clause.expression, scope))),
    );
    const start = matched === -1 ? clauses.findIndex(ts.isDefaultClause) : matched;
    if (start === -1) return undefined;
    for (const clause of clauses.slice(start)) {
      const completion = executeAll(clause.statements, scope);
      if (completion === undefined) continue;
      return completion.kind === "break" && isOwnExit(completion, labels) ? undefined : completion;
    }
    return undefined;
  };

  const getRunningClass = (value: JsObject): RunningCode | undefined => {
    const parts = classes.get(value);
    return (
      parts && {
        node: parts.node,
        receiver: value,
        find: (name) => find(parts.scope, name),
      }
    );
  };

  heap.listDeclared = createDeclaredNames();
  heap.getClassNode = (object) => classes.get(object)?.node;

  heap.listHandedReach = (held) =>
    listReached({
      heap,
      code: undefined,
      held,
      earlier: heap.getReach(),
      isStrict: false,
      getClass: getRunningClass,
    }).reach;

  const loseMoved = () => {
    const held = heap.listMoved();
    if (held.length === 0) return;
    const reach = heap.listHandedReach?.(held);
    if (
      reach === undefined ||
      reach.isCallerReached ||
      reach.isReplacingBuiltins ||
      reach.builtinKeys.size > 0
    ) {
      throw heap.createUnread();
    }
    heap.lose(reach);
  };

  const skip = (
    part: ts.Statement | ts.Expression,
    scope: Scope,
    cause: TlaTypeScriptError,
    held: readonly JsValue[] = [],
  ) => {
    const isStrict = heap.partMode !== "refuse";
    const isValueUnknown = cause instanceof TlaUnknownValueError;
    if (heap.isInheritedUsed() || (isStrict && !isValueUnknown)) throw cause;
    const reached = listReached({
      heap,
      code: { node: part, receiver: scope.frame.receiver, find: (name) => find(scope, name) },
      held,
      earlier: heap.getReach(),
      isStrict,
      getClass: getRunningClass,
    });
    const reach = isValueUnknown ? reached.reach : undefined;
    if (isStrict) {
      if (reach === undefined || reach.isCallerReached || reach.isReplacingBuiltins) {
        throw cause;
      }
      if (heap.partMode === "offer") {
        heap.partMode = "offered";
        heap.offeredPart = part;
        throw cause;
      }
      heap.lose(reach);
    }
    heap.skip({ part, cause }, reach, reached.isCallerReached);
    if (!open.includes("try")) heap.skippedCause ??= cause;
  };

  const isKnownText = (receiver: ts.Expression, scope: Scope) => {
    const node = skipCasts(receiver);
    return ts.isIdentifier(node)
      ? heap.isText(heap.resolve(find(scope, node.text)?.value))
      : ts.isStringLiteralLike(node) || ts.isTemplateExpression(node);
  };

  const isComparingTexts = (node: ts.Expression, scope: Scope) => {
    const call = skipCasts(node);
    return (
      ts.isCallExpression(call) &&
      ts.isPropertyAccessExpression(call.expression) &&
      call.expression.name.text === "localeCompare" &&
      isKnownText(call.expression.expression, scope) &&
      heap.isHostTextMethod("localeCompare")
    );
  };

  const createGiven = (given: ts.Expression | undefined, scope: Scope) => {
    if (given === undefined || !isComparingTexts(given, scope)) {
      return heap.createSkipped("what skipped code gives");
    }
    if (heap.test(heap.createUnknown("boolean"))) return 0;
    return heap.test(heap.createUnknown("boolean")) ? 1 : -1;
  };

  const createResult = (given: ts.Expression | undefined, scope: Scope) =>
    given !== undefined && isMakingBoolean(skipCasts(given))
      ? heap.createUnknown("boolean")
      : createGiven(given, scope);

  const leaveSkipped = (part: ts.Statement, scope: Scope): Completion | undefined => {
    const exits = listExits(part);
    const isEnding = exits.includes(part) || ts.isThrowStatement(part);
    if (!isEnding && heap.test(heap.createUnknown("boolean"))) return undefined;
    for (const exit of exits) {
      if (!heap.test(heap.createUnknown("boolean"))) continue;
      if (exit !== part && !isNamingInner(part, exit)) return executeAll([exit], scope);
      return {
        kind: "return",
        value:
          exit === part
            ? createResult(getGiven(part), scope)
            : heap.createSkipped("what skipped code returns"),
      };
    }
    throw new Thrown(heap.createSkipped("what skipped code throws"), part);
  };

  const isOutermost = (part: ts.Node) =>
    ts.isBlock(part) &&
    (ts.isFunctionLike(part.parent) ||
      (ts.isTryStatement(part.parent) && open.indexOf("try") === open.length - 1));

  const isSkippable = (part: ts.Statement | ts.Expression, scope: Scope) =>
    scope.frame.instance === "ready" &&
    (heap.isCallRunning?.() === true || heap.partMode !== "refuse") &&
    heap.partMode !== "offered" &&
    (heap.partMode !== "block" || isOutermost(part)) &&
    !isInHelper(part) &&
    !(ts.isStatement(part) && isUsing(part)) &&
    !isSuspending(part);

  const requireSkipped = (part: ts.Statement | ts.Expression, scope: Scope, error: unknown) => {
    if (!(error instanceof TlaTypeScriptError) || open.length === 0 || !isSkippable(part, scope)) {
      throw error;
    }
    skip(part, scope, error);
  };

  const skipFailed = (part: ts.Statement, scope: Scope, error: unknown): Completion | undefined => {
    requireSkipped(part, scope, error);
    for (const name of listDeclaredNames(part)) {
      const isInitialized = scope.bindings.get(name)?.isInitialized;
      if (isInitialized === false) {
        initialize(scope, name, createResult(getGiven(part), scope));
      }
    }
    for (const node of listAssignedNames(part)) {
      const binding = find(scope, node.text);
      if (binding?.kind === "variable" && binding.isInitialized && !heap.isOld(binding)) {
        const found = findAssigned(binding, node, scope);
        if (found !== undefined) {
          setAssigned(found.assigned, found.outer);
          continue;
        }
        const isInteger = getIntegerTerm(heap.resolve(binding.value)) !== undefined;
        const given = isInteger
          ? createGiven(getGiven(part), scope)
          : heap.createSkipped("what skipped code gives");
        heap.setBinding(binding, given);
      }
    }
    return leaveSkipped(part, scope);
  };

  const skipExpression = (
    part: ts.Expression,
    scope: Scope,
    error: unknown,
    held: readonly JsValue[] = [],
  ) => {
    if (
      !(error instanceof TlaUnknownValueError) ||
      open.length === 0 ||
      !isSkippable(part, scope)
    ) {
      throw error;
    }
    skip(part, scope, error, held);
    if (!heap.test(heap.createUnknown("boolean"))) {
      throw new Thrown(heap.createSkipped("what skipped code throws"), part);
    }
  };

  const isGlobalRead = (value: ts.Expression, scope: Scope): boolean => {
    let node = skipCasts(value);
    while (isMemberAccess(node) && getKey(node) !== undefined) node = skipCasts(node.expression);
    return ts.isIdentifier(node) && find(scope, node.text) === undefined;
  };

  const skipCall = (
    node: ts.CallExpression | ts.NewExpression | ts.TaggedTemplateExpression,
    scope: Scope,
    error: unknown,
  ) => {
    const callee = ts.isTaggedTemplateExpression(node) ? node.tag : node.expression;
    if (!isGlobalRead(callee, scope)) throw error;
    const given = listArguments(node);
    const isApart = heap.partMode === "refuse" && given.some(isRunningCode);
    if (isApart) skipExpression(callee, scope, error);
    const held = isApart ? evaluateArguments(given, scope).filter(isMaybeObject) : [];
    skipExpression(isApart ? callee : node, scope, error, held);
    return heap.createSkipped("what skipped code gives");
  };

  const isTaken = (condition: ts.Expression, scope: Scope) => {
    try {
      return isTruthy(evaluate(condition, scope));
    } catch (error) {
      skipExpression(condition, scope, error);
      return heap.test(heap.createUnknown("boolean"));
    }
  };

  const evaluateResult = (result: ts.Expression, scope: Scope) => {
    try {
      return evaluate(result, scope);
    } catch (error) {
      const name = skipCasts(result);
      const isReading = ts.isIdentifier(name) && find(scope, name.text)?.isInitialized === true;
      if (
        !isReading ||
        scope !== subjectScope ||
        !(error instanceof TlaUnknownValueError) ||
        !isSkippable(result, scope)
      ) {
        throw error;
      }
      heap.skippedCause ??= error;
      return heap.createSkipped("what skipped code gives");
    }
  };

  const evaluateSubject = (body: ts.Expression, scope: Scope) => {
    open.push("subject");
    try {
      return evaluateResult(body, scope);
    } catch (error) {
      requireSkipped(body, scope, error);
      if (heap.test(heap.createUnknown("boolean"))) return createResult(body, scope);
      throw new Thrown(heap.createSkipped("what skipped code throws"), body);
    } finally {
      open.pop();
    }
  };

  const executeSubject = (body: ts.Block, scope: Scope) => {
    open.push("subject");
    try {
      return executeAll(body.statements, scope);
    } catch (error) {
      return skipFailed(body, scope, error);
    } finally {
      open.pop();
    }
  };

  const executeTry = (node: ts.TryStatement, scope: Scope): Completion | undefined => {
    const runCatch = (thrown: Thrown) => {
      const clause = getPresent(node.catchClause);
      const inner = createScope(scope);
      const name = clause.variableDeclaration?.name;
      if (name !== undefined) {
        for (const bound of getBoundNames(name)) declare(inner, bound.text, "variable");
        assignPart(name, undefined, thrown.value, inner, "initialize");
      }
      return execute(clause.block, inner);
    };
    const runTried = () => {
      if (isInHelper(node)) return execute(node.tryBlock, scope);
      open.push("try");
      try {
        return execute(node.tryBlock, scope);
      } catch (error) {
        return skipFailed(node.tryBlock, scope, error);
      } finally {
        open.pop();
      }
    };
    const runBlock = () => {
      if (node.catchClause === undefined) return runTried();
      try {
        return heap.handle(runTried);
      } catch (error) {
        if (!(error instanceof Thrown)) throw error;
        return runCatch(error);
      }
    };
    if (node.finallyBlock === undefined) return runBlock();
    let completion: Completion | undefined;
    try {
      completion = heap.handle(runBlock);
    } catch (error) {
      if (!(error instanceof Thrown || error instanceof Left)) throw error;
      const replaced = execute(node.finallyBlock, scope);
      if (replaced !== undefined) return replaced;
      throw error;
    }
    return execute(node.finallyBlock, scope) ?? completion;
  };

  const execute = (
    node: ts.Statement,
    scope: Scope,
    labels: readonly string[] = [],
  ): Completion | undefined => {
    heap.node = node;
    if (ts.isExpressionStatement(node)) {
      evaluate(node.expression, scope);
      return undefined;
    }
    if (ts.isVariableStatement(node)) {
      if (!isErased(node)) executeList(node.declarationList, scope);
      return undefined;
    }
    if (ts.isReturnStatement(node)) {
      return {
        kind: "return",
        value: node.expression === undefined ? undefined : evaluateResult(node.expression, scope),
      };
    }
    if (ts.isIfStatement(node)) {
      const branch = isTaken(node.expression, scope) ? node.thenStatement : node.elseStatement;
      if (branch === undefined) return undefined;
      return ts.isBlock(branch) ? execute(branch, scope) : executeAll([branch], scope);
    }
    if (ts.isBlock(node)) {
      const inner = createScope(scope);
      declareStatements(node.statements, inner);
      return executeAll(node.statements, inner);
    }
    if (ts.isThrowStatement(node)) {
      const value = evaluate(node.expression, scope);
      throw new Thrown(value, node);
    }
    if (ts.isTryStatement(node)) return executeTry(node, scope);
    if (ts.isForStatement(node)) return executeFor(node, scope, labels);
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      return executeForEach(node, scope, labels);
    }
    if (ts.isWhileStatement(node) || ts.isDoStatement(node)) {
      const rule = findLoopRule(node, scope);
      if (rule !== undefined) {
        return runTurn(rule, scope, node, labels, {
          isTestedFirst: ts.isWhileStatement(node),
          isGoing: () => isTruthy(evaluate(node.expression, scope)),
          step: () => {},
        });
      }
    }
    if (ts.isWhileStatement(node)) {
      return runLoop(
        (turn) => execute(node.statement, turn),
        labels,
        () => (isTruthy(evaluate(node.expression, scope)) ? scope : undefined),
      );
    }
    if (ts.isDoStatement(node)) {
      let isFirst = true;
      return runLoop(
        (turn) => execute(node.statement, turn),
        labels,
        () => {
          const isRunning = isFirst || isTruthy(evaluate(node.expression, scope));
          isFirst = false;
          return isRunning ? scope : undefined;
        },
      );
    }
    if (ts.isSwitchStatement(node)) return executeSwitch(node, scope, labels);
    if (ts.isLabeledStatement(node)) {
      const completion = execute(node.statement, scope, [...labels, node.label.text]);
      return completion?.kind === "break" && completion.label === node.label.text
        ? undefined
        : completion;
    }
    if (ts.isBreakStatement(node)) return { kind: "break", label: node.label?.text };
    if (ts.isContinueStatement(node)) return { kind: "continue", label: node.label?.text };
    if (ts.isClassDeclaration(node)) {
      const name = node.name?.text ?? "default";
      if (!isErased(node)) initialize(scope, name, createClass(node, name, scope));
      return undefined;
    }
    if (ts.isExportAssignment(node)) {
      initialize(scope, "default", evaluateNamed(node.expression, "default", scope));
      return undefined;
    }
    if (ts.isFunctionDeclaration(node) && hoisted.has(node)) {
      const name = getPresent(node.name).text;
      const outer = scope.parent === undefined ? undefined : find(scope.parent, name);
      if (outer !== undefined)
        heap.setBinding(
          outer,
          readVariable(getPresent(scope.bindings.get(name)), getPresent(node.name), scope),
        );
      return undefined;
    }
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isEmptyStatement(node) ||
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      isErased(node)
    ) {
      return undefined;
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove the statement ${node.getText().split("\n")[0]}`,
      node,
    );
  };

  const readDisposer = (value: JsValue) => {
    if (value === undefined || value === null) return undefined;
    if (!heap.isObject(value)) throw heap.createError("TypeError", "a value is not an object");
    const disposer = heap.get(value, Symbol.dispose);
    if (disposer === undefined || disposer === null) {
      throw heap.createError("TypeError", "a value has no Symbol.dispose");
    }
    return disposer;
  };

  const disposeThrown = (disposer: JsValue, value: JsValue) => {
    try {
      heap.call(disposer, value, []);
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      throw heap.refuseValue("an error that hides another one from a using declaration");
    }
  };

  const disposeAfter = (value: JsValue, run: () => Completion | undefined) => {
    const disposer = readDisposer(value);
    if (disposer === undefined) return run();
    let completion: Completion | undefined;
    try {
      completion = heap.handle(run);
    } catch (error) {
      if (error instanceof Left) {
        throw heap.refuseValue("a using declaration in a generator that is closing");
      }
      if (error instanceof Thrown) disposeThrown(disposer, value);
      throw error;
    }
    heap.call(disposer, value, []);
    return completion;
  };

  const executeUsing = (
    declarations: readonly ts.VariableDeclaration[],
    rest: readonly ts.Statement[],
    scope: Scope,
  ): Completion | undefined => {
    if (declarations.length === 0) return executeAll(rest, scope);
    const value = readDeclared(declarations[0], scope);
    return disposeAfter(value, () => {
      assignPart(declarations[0].name, undefined, value, scope, "initialize");
      return executeUsing(declarations.slice(1), rest, scope);
    });
  };

  const executeAll = (
    statements: readonly ts.Statement[],
    scope: Scope,
  ): Completion | undefined => {
    for (const [index, statement] of statements.entries()) {
      if (isUsing(statement)) {
        const declarations = statement.declarationList.declarations;
        return executeUsing(declarations, statements.slice(index + 1), scope);
      }
      let completion: Completion | undefined;
      try {
        completion = execute(statement, scope);
      } catch (error) {
        completion = skipFailed(statement, scope, error);
      }
      if (completion !== undefined) return completion;
    }
    return undefined;
  };

  const createModuleScope = () => createScope(undefined, createStaticFrame(undefined, undefined));

  /** Runs a CommonJS module, whose code Node puts in a function with these parameters. */
  const executeCommonJs = (
    file: ts.SourceFile,
    receiver: JsObject,
    parameters: readonly (readonly [string, JsValue])[],
  ) => {
    files.add(file);
    const scope = createScope(undefined, {
      ...createStaticFrame(receiver, undefined),
      isStrict: hasUseStrict(file.statements),
      args: parameters.map((parameter) => parameter[1]),
    });
    for (const [name, value] of parameters) {
      declare(scope, name, "variable");
      initialize(scope, name, value);
    }
    declareVariables(file, scope);
    declareStatements(file.statements, scope);
    executeAll(file.statements, scope);
  };

  const compileFunction = (texts: readonly string[]) => {
    const parameters = texts.slice(0, -1).join();
    const text = `(function anonymous(${parameters}\n) {\n${texts.at(-1) ?? ""}\n})`;
    const file = ts.createSourceFile(
      "function.cjs",
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    );
    files.add(file);
    const statement = file.statements[0];
    const scope = createScope(undefined, {
      ...createStaticFrame(undefined, undefined),
      isStrict: false,
    });
    return evaluate(
      getPresent(ts.isExpressionStatement(statement) ? statement.expression : undefined),
      scope,
    );
  };

  const declareModule = (file: ts.SourceFile, scope: Scope) => {
    files.add(file);
    declareVariables(file, scope);
    declareStatements(file.statements, scope);
    if (file.statements.some(ts.isExportAssignment)) declare(scope, "default", "constant");
  };

  const findClass = (declaration: ts.ClassLikeDeclaration): FoundClass | undefined => {
    const file = declaration.getSourceFile();
    const found = [...classes].filter((entry) =>
      file.isDeclarationFile
        ? heap.get(entry[0], "name") === declaration.name?.text
        : entry[1].node.pos === declaration.pos &&
          entry[1].node.getSourceFile().fileName === file.fileName,
    );
    if (found.length === 0 || (file.isDeclarationFile && found.length > 1)) return undefined;
    const created = found[0][0];
    const listParts = () => {
      const parts: ClassParts[] = [];
      for (let owner: JsObject | null = created; owner !== null; owner = owner.prototype) {
        const part = classes.get(owner);
        if (part !== undefined) parts.push(part);
      }
      return parts;
    };
    return {
      created,
      listFields: () => listParts().flatMap((part) => part.fields),
      listMethods: () => listParts().flatMap((part) => part.methods),
    };
  };

  return {
    findClass,
    loseMoved,
    loopRules,
    createModuleScope,
    declareModule,
    executeCommonJs,
    compileFunction,
    readBinding,
    executeModule: (file: ts.SourceFile, scope: Scope) => executeAll(file.statements, scope),
  };
};
