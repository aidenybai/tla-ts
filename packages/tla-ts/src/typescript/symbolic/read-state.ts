import ts from "@typescript/typescript6";
import { getValueSymbol, isAssignment, isUpdate } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isLocalsTypeNode } from "../spec/locals";
import { isLibraryNode } from "./class-members";
import type { ModuleValues } from "./module-values";

export const HELPER_PREFIX = "$tla";

type StateKind = "primitive" | "constant" | "object";

export interface NamedState {
  name: string;
  kind: StateKind;
  isAssigned: boolean;
  isWritten: boolean;
  declaration?: ts.Declaration;
  node?: ts.Node;
}

/** A mention of a static field whose name is private, a string or computed. */
export interface FieldAccess {
  field: ts.PropertyDeclaration;
  node: ts.Node;
  /** Whether only the key fits, so the code names this field if the object is the class. */
  isByKey: boolean;
  /** Whether the code that names the field may run with the code that was asked about. */
  isLive: boolean;
}

/** What a piece of code does with state, through every function that it names. */
export interface StateUse {
  states: NamedState[];
  isWriting: boolean;
  fields: FieldAccess[];
  /** Whether the part that may run writes into an object or calls the host. */
  isLiveWriting: boolean;
  /** The classes that this code may hand out, and undefined for one that isn't known. */
  shown: (ts.ClassLikeDeclaration | undefined)[];
  /** The same for code that runs only while the module loads. */
  stored: (ts.ClassLikeDeclaration | undefined)[];
}

export const isFunctionValue = (node: ts.Expression | undefined) =>
  node !== undefined &&
  (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node));

const isInFunction = (node: ts.Node) =>
  ts.findAncestor(node.parent, (outer) => ts.isFunctionLike(outer)) !== undefined;

export const isStatic = (node: ts.Declaration) =>
  (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static) !== 0;

export const isConst = (node: ts.Declaration) =>
  (ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const) !== 0;

const isLabel = (node: ts.Identifier) =>
  (ts.isLabeledStatement(node.parent) || ts.isBreakOrContinueStatement(node.parent)) &&
  node.parent.label === node;

export const isAssignmentTarget = (node: ts.Node) =>
  ts.isBinaryExpression(node.parent) &&
  node.parent.left === node &&
  node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;

export const isPrimitiveType = (type: ts.Type): boolean =>
  type.isUnion()
    ? type.types.every(isPrimitiveType)
    : (type.flags &
        (ts.TypeFlags.StringLike |
          ts.TypeFlags.NumberLike |
          ts.TypeFlags.BooleanLike |
          ts.TypeFlags.BigIntLike |
          ts.TypeFlags.Undefined |
          ts.TypeFlags.Null)) !==
      0;

const isOwnField = (target: ts.Expression) => {
  if (
    !ts.isPropertyAccessExpression(target) ||
    target.expression.kind !== ts.SyntaxKind.ThisKeyword
  ) {
    return false;
  }
  const owner = ts.findAncestor(
    target,
    (outer) =>
      ts.isPropertyDeclaration(outer) || (ts.isFunctionLike(outer) && !ts.isArrowFunction(outer)),
  );
  return owner !== undefined && ts.isClassLike(owner.parent);
};

export const getWrittenTarget = (node: ts.Node) => {
  if (ts.isDeleteExpression(node)) return node.expression;
  if (isUpdate(node)) return node.operand;
  return isAssignment(node) ? node.left : undefined;
};

const CODE_NAMES = new Set([
  "Function",
  "__defineGetter__",
  "__defineSetter__",
  "constructor",
  "eval",
]);

const WRITING_NAMES = new Set([
  ...CODE_NAMES,
  "Object",
  "Reflect",
  "__proto__",
  "apply",
  "bind",
  "call",
  "prototype",
]);

export const isWritingName = (name: string) => WRITING_NAMES.has(name);

const isNamed = (node: ts.Node, names: ReadonlySet<string>) =>
  (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && names.has(node.text);

export const getOutermostCast = (node: ts.Node): ts.Node => {
  let current = node;
  while (ts.isExpression(current.parent) && skipCasts(current.parent) !== current.parent) {
    current = current.parent;
  }
  return current;
};

export const isCalled = (node: ts.Node) =>
  (ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent)) &&
  node.parent.expression === node;

export const isCalledWithHolder = (access: ts.Node) =>
  isCalled(access) ||
  (ts.isTaggedTemplateExpression(access.parent) && access.parent.tag === access);

export const SCHEDULERS = new Set([
  "clearImmediate",
  "clearInterval",
  "clearTimeout",
  "queueMicrotask",
  "setImmediate",
  "setInterval",
  "setTimeout",
]);

/** Whether a global only makes the host run a function after this code. */
export const isScheduling = (node: ts.Identifier) =>
  (SCHEDULERS.has(node.text) && isCalled(node)) ||
  (node.text === "process" &&
    ts.isPropertyAccessExpression(node.parent) &&
    node.parent.name.text === "nextTick" &&
    isCalled(node.parent));

const getInitializer = (declaration: ts.Declaration) =>
  ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined
    ? skipCasts(declaration.initializer)
    : declaration;

const getFrozenLiteral = (node: ts.Node | undefined) => {
  if (
    node === undefined ||
    !ts.isCallExpression(node) ||
    !ts.isPropertyAccessExpression(node.expression) ||
    node.expression.name.text !== "freeze" ||
    !ts.isIdentifier(node.expression.expression) ||
    node.expression.expression.text !== "Object" ||
    node.arguments.length !== 1
  ) {
    return undefined;
  }
  const argument = node.arguments[0];
  const held = ts.isAsExpression(argument) ? argument.expression : argument;
  return ts.isObjectLiteralExpression(held) || ts.isArrayLiteralExpression(held)
    ? { freezer: node.expression.expression, held }
    : undefined;
};

export const isObjectWrite = (node: ts.Node) => {
  const target = getWrittenTarget(node);
  return (
    (target !== undefined && !ts.isIdentifier(target)) ||
    ((ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      !ts.isVariableDeclarationList(node.initializer)) ||
    (isNamed(node, WRITING_NAMES) && getFrozenLiteral(node.parent.parent) === undefined)
  );
};

export const isDeclared = (node: ts.Identifier) =>
  (ts.isVariableDeclaration(node.parent) ||
    ts.isParameter(node.parent) ||
    ts.isBindingElement(node.parent) ||
    ts.isFunctionDeclaration(node.parent) ||
    ts.isClassDeclaration(node.parent)) &&
  node.parent.name === node;

export const isPropertyName = (node: ts.Identifier) =>
  (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
  (ts.isBindingElement(node.parent) && node.parent.propertyName === node) ||
  ts.isLabeledStatement(node.parent) ||
  ts.isBreakOrContinueStatement(node.parent);

export const isHelperCall = (node: ts.Node) =>
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text.startsWith(HELPER_PREFIX);

export const isHelper = (node: ts.Node) =>
  (ts.isVariableDeclaration(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node)) &&
  node.name !== undefined &&
  ts.isIdentifier(node.name) &&
  node.name.text.startsWith(HELPER_PREFIX);

export const isInHelper = (node: ts.Node) => ts.findAncestor(node, isHelper) !== undefined;

const isContractMethod = (node: ts.Node) => {
  if (!ts.isPropertyAccessExpression(node)) return false;
  const argument = ts.isArrowFunction(node.parent) ? node.parent : node;
  return (
    ts.isCallExpression(argument.parent) &&
    ts.isIdentifier(argument.parent.expression) &&
    argument.parent.expression.text.startsWith(HELPER_PREFIX)
  );
};

const isPackageImport = (node: ts.Node) =>
  ts.isImportDeclaration(node) &&
  ts.isStringLiteral(node.moduleSpecifier) &&
  node.moduleSpecifier.text !== "tla" &&
  !node.moduleSpecifier.text.startsWith(".");

const isInWrittenTarget = (node: ts.Node) =>
  ts.findAncestor(
    node,
    (outer) =>
      outer.parent !== undefined &&
      (getWrittenTarget(outer.parent) === outer ||
        ((ts.isForOfStatement(outer.parent) || ts.isForInStatement(outer.parent)) &&
          outer.parent.initializer === outer)),
  ) !== undefined;

/** Whether this code may write into an object that isn't the instance whose method runs. */
export const isWritingObjects = (node: ts.Node): boolean => {
  if (isLocalsTypeNode(node) || isHelper(node) || isContractMethod(node)) return false;
  const target = getWrittenTarget(node);
  return (
    (isObjectWrite(node) && (target === undefined || !isOwnField(target))) ||
    isPackageImport(node) ||
    ts.forEachChild(node, isWritingObjects) === true
  );
};

export const getReadKey = (node: ts.Node) => {
  const owner = getOutermostCast(node);
  const read = owner.parent;
  if (ts.isPropertyAccessExpression(read) && read.expression === owner) return read.name.text;
  return ts.isElementAccessExpression(read) &&
    read.expression === owner &&
    (ts.isStringLiteralLike(read.argumentExpression) ||
      ts.isNumericLiteral(read.argumentExpression))
    ? read.argumentExpression.text
    : undefined;
};

const IMPLICIT_NAMES = new Set([
  "constructor",
  "next",
  "return",
  "then",
  "throw",
  "toJSON",
  "toLocaleString",
  "toString",
  "valueOf",
]);

const isStaticField = (node: ts.Node): node is ts.PropertyDeclaration =>
  ts.isPropertyDeclaration(node) && isStatic(node);

const getFixedKey = (node: ts.Node) =>
  ts.isStringLiteralLike(node) || ts.isNumericLiteral(node) ? node.text : undefined;

const listQuotedFields = (files: readonly ts.SourceFile[]) => {
  const fields: { field: ts.PropertyDeclaration; key: string }[] = [];
  const visit = (node: ts.Node) => {
    if (isStaticField(node)) {
      const name = ts.isComputedPropertyName(node.name) ? node.name.expression : node.name;
      const key = getFixedKey(name);
      if (key !== undefined) fields.push({ field: node, key });
    }
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);
  return fields;
};

const findPrivateMember = (name: ts.PrivateIdentifier) => {
  const getMember = (owner: ts.ClassLikeDeclaration) =>
    owner.members.find(
      (member) =>
        member.name !== undefined &&
        ts.isPrivateIdentifier(member.name) &&
        member.name.text === name.text,
    );
  const owner = ts.findAncestor(
    name,
    (outer): outer is ts.ClassLikeDeclaration =>
      ts.isClassLike(outer) && getMember(outer) !== undefined,
  );
  return owner && getMember(owner);
};

const findMember = (node: ts.Node) =>
  ts.findAncestor(
    node,
    (outer): outer is ts.ClassElement => ts.isClassElement(outer) && ts.isClassLike(outer.parent),
  );

const getMemberName = (member: ts.ClassElement) =>
  member.name !== undefined && (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name))
    ? member.name.text
    : member.name && getFixedKey(member.name);

/** Lists the class members that may run when code that names these members does. */
const listLive = (
  mentions: ReadonlyMap<ts.ClassElement | undefined, ReadonlySet<string>>,
  started: ReadonlySet<ts.ClassElement | undefined>,
) => {
  const live = new Set<ts.ClassElement | undefined>();
  const names = new Set<string>();
  const isMaybeRun = (member: ts.ClassElement | undefined) => {
    const name = member && getMemberName(member);
    return started.has(member) || name === undefined || names.has(name) || IMPLICIT_NAMES.has(name);
  };
  let known = -1;
  while (known !== live.size) {
    known = live.size;
    for (const [member, used] of mentions) {
      if (live.has(member) || !isMaybeRun(member)) continue;
      live.add(member);
      for (const name of used) names.add(name);
    }
  }
  return live;
};

const isMaybeClass = (type: ts.Type) =>
  (type.flags & ts.TypeFlags.Any) !== 0 ||
  type.getConstructSignatures().length > 0 ||
  type.symbol?.valueDeclaration?.kind === ts.SyntaxKind.ClassDeclaration;

const isRunAtLoad = (node: ts.Node) =>
  !ts.isClassLike(node) &&
  ts.findAncestor(
    node,
    (outer) => ts.isFunctionLike(outer) || (ts.isPropertyDeclaration(outer) && !isStatic(outer)),
  ) === undefined;

const isClassShown = (node: ts.Identifier) =>
  !isDeclared(node) &&
  getReadKey(node) === undefined &&
  !ts.isPartOfTypeNode(node) &&
  !ts.isExpressionWithTypeArguments(node.parent) &&
  !ts.isExportSpecifier(node.parent) &&
  !(
    ts.isBinaryExpression(node.parent) &&
    node.parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword
  );

/** Reads what the code of these declarations may do with the variables and objects of the program's modules. */
export const readStateUse = (
  checker: ts.TypeChecker,
  roots: readonly ts.Declaration[],
  files: readonly ts.SourceFile[],
  values: ModuleValues,
): StateUse => {
  const seen = new Set<ts.Node>();
  const unshared = new Set<ts.Node>();
  const fields: Omit<FieldAccess, "isLive">[] = [];
  const showing: { node: ts.Node; owner: ts.ClassLikeDeclaration | undefined }[] = [];
  const mentions = new Map<ts.ClassElement | undefined, Set<string>>();
  const quoted = listQuotedFields(files);
  const writers: ts.Node[] = [];
  const use: StateUse = {
    states: [],
    isWriting: false,
    fields: [],
    isLiveWriting: false,
    shown: [],
    stored: [],
  };

  const mention = (node: ts.Node, name: string) => {
    const member = findMember(node);
    const known = mentions.get(member);
    if (known === undefined) mentions.set(member, new Set([name]));
    else known.add(name);
  };

  const getKind = (declaration: ts.Declaration): StateKind => {
    const value = values.get(declaration)?.value;
    if (
      (value?.kind === "primitive" || ts.isPropertyDeclaration(declaration)) &&
      isPrimitiveType(checker.getTypeAtLocation(declaration))
    ) {
      return "primitive";
    }
    return value?.kind === "plain" &&
      value.isFlat &&
      isConst(declaration) &&
      (value.isLocked || ts.isObjectLiteralExpression(getInitializer(declaration)))
      ? "constant"
      : "object";
  };

  const isUnshared = (declaration: ts.Declaration) => {
    const held = values.get(declaration)?.value;
    const name = ts.getNameOfDeclaration(declaration);
    const value = getInitializer(declaration);
    if (
      held?.kind !== "plain" ||
      name === undefined ||
      !ts.isIdentifier(name) ||
      !(
        held.isLocked ||
        ts.isObjectLiteralExpression(value) ||
        ts.isArrayLiteralExpression(value)
      ) ||
      (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export) !== 0
    ) {
      return false;
    }
    const isShared = (node: ts.Node): boolean => {
      if (isLocalsTypeNode(node)) return false;
      if (!ts.isIdentifier(node)) return ts.forEachChild(node, isShared) === true;
      if (node.text === "eval") return true;
      if (
        node === name ||
        node.text !== name.text ||
        getValueSymbol(checker, node)?.valueDeclaration !== declaration
      ) {
        return false;
      }
      const key = getReadKey(node);
      return (
        key === undefined || !held.keys.has(key) || (!held.isLocked && isInWrittenTarget(node))
      );
    };
    return !files.some(isShared);
  };

  const isFixed = (declaration: ts.Declaration) =>
    ts.isVariableDeclaration(declaration) &&
    isConst(declaration) &&
    (isFunctionValue(declaration.initializer) || getKind(declaration) === "primitive");

  const visitDeclaration = (
    declaration: ts.Declaration,
    name: string,
    options: { isAssigned: boolean; isWritten: boolean; node?: ts.Node },
  ) => {
    if (isLibraryNode(declaration)) return;
    if (ts.isExportAssignment(declaration)) return visit(declaration.expression);
    if (ts.isSourceFile(declaration)) return visit(declaration);
    if (unshared.has(declaration)) return;
    if (isUnshared(declaration)) {
      unshared.add(declaration);
      return;
    }
    if (declaration.getSourceFile().isDeclarationFile) {
      use.states.push({ name, kind: "object", ...options, declaration });
    } else if (ts.isPropertyDeclaration(declaration) && isStatic(declaration)) {
      use.states.push({
        name,
        kind: getKind(declaration),
        ...options,
        isWritten: true,
        declaration,
      });
    } else if (
      ts.isFunctionLike(declaration) ||
      ts.isClassLike(declaration) ||
      isFixed(declaration)
    ) {
      visit(declaration);
    } else if (
      !ts.isParameter(declaration) &&
      !ts.isTypeParameterDeclaration(declaration) &&
      !ts.isPropertyDeclaration(declaration) &&
      !ts.isPropertySignature(declaration) &&
      !ts.isPropertyAssignment(declaration) &&
      !ts.isShorthandPropertyAssignment(declaration) &&
      !ts.isEnumDeclaration(declaration) &&
      !ts.isEnumMember(declaration) &&
      !isInFunction(declaration)
    ) {
      use.states.push({ name, kind: getKind(declaration), ...options, declaration });
    }
  };

  const visitName = (node: ts.Identifier) => {
    if (node.text.startsWith(HELPER_PREFIX) || isLabel(node)) return;
    const symbol = getValueSymbol(checker, node);
    const isOfHost =
      symbol?.declarations?.every((held) => held.getSourceFile().isDeclarationFile) !== false;
    if (isOfHost && isScheduling(node)) return;
    if (symbol === undefined && isPropertyName(node) && node.text !== "constructor") return;
    const isRunningAny = ["constructor", "eval", "globalThis"].includes(node.text);
    if (symbol === undefined || isRunningAny) {
      use.states.push({
        name: node.text,
        kind: "object",
        isAssigned: false,
        isWritten: true,
        node: isRunningAny ? undefined : node,
      });
      return;
    }
    for (const declaration of symbol.declarations ?? []) {
      if (ts.isSourceFile(declaration)) {
        if (!ts.isPropertyAccessExpression(node.parent) || node.parent.expression !== node) {
          use.states.push({ name: node.text, kind: "object", isAssigned: false, isWritten: true });
        }
        continue;
      }
      if (ts.isClassLike(declaration) && isClassShown(node)) {
        showing.push({ node, owner: declaration });
      }
      visitDeclaration(declaration, node.text, {
        isAssigned: isAssignmentTarget(node),
        isWritten: isInWrittenTarget(node),
        node,
      });
    }
  };

  const visitKey = (
    access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    key: string,
  ) => {
    const member = checker.getSymbolAtLocation(
      ts.isPropertyAccessExpression(access) ? access.name : access.argumentExpression,
    );
    for (const held of quoted) {
      if (held.key !== key) continue;
      const isByKey = member?.declarations?.includes(held.field) !== true;
      fields.push({ field: held.field, node: access, isByKey });
    }
  };

  const showTarget = (node: ts.Node, target: ts.Expression) => {
    if (!isMaybeClass(checker.getTypeAtLocation(target))) return;
    const declaration = getValueSymbol(checker, skipCasts(target))?.valueDeclaration;
    const owner =
      declaration !== undefined && ts.isClassLike(declaration) ? declaration : undefined;
    showing.push({ node, owner });
  };

  const visitElement = (node: ts.ElementAccessExpression) => {
    const key = getFixedKey(node.argumentExpression);
    if (key !== undefined) return visitKey(node, key);
    const isIndex =
      (checker.getTypeAtLocation(node.argumentExpression).flags & ts.TypeFlags.NumberLike) !== 0;
    if (!isIndex) showTarget(node, node.expression);
  };

  const visitPrivateName = (node: ts.PrivateIdentifier) => {
    const member = findPrivateMember(node);
    if (member === undefined || member.name === node) return;
    if (isStaticField(member)) fields.push({ field: member, node: node.parent, isByKey: false });
    else visit(member);
  };

  const noteMembers = (node: ts.Node) => {
    const name =
      ts.isIdentifier(node) || ts.isPrivateIdentifier(node) ? node.text : getFixedKey(node);
    if (name !== undefined) mention(node, name);
    if (ts.isPropertyAccessExpression(node) && !ts.isPrivateIdentifier(node.name)) {
      visitKey(node, node.name.text);
    }
    if (ts.isElementAccessExpression(node)) visitElement(node);
    if (isNamed(node, WRITING_NAMES)) {
      const call = getOutermostCast(node.parent).parent;
      const target = ts.isCallExpression(call) ? call.arguments.at(0) : undefined;
      if (target === undefined || ts.isSpreadElement(target)) {
        showing.push({ node, owner: undefined });
      } else showTarget(node, target);
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword && getReadKey(node) === undefined) {
      showing.push({ node, owner: undefined });
    }
  };

  const isLibraryCall = (node: ts.Node) =>
    ts.isCallExpression(node) &&
    !ts.isIdentifier(node.expression) &&
    checker
      .getSymbolAtLocation(
        ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression,
      )
      ?.declarations?.every((declaration) => !isLibraryNode(declaration)) !== true;

  const visit = (node: ts.Node) => {
    if (seen.has(node) || isLocalsTypeNode(node)) return;
    seen.add(node);
    if (isObjectWrite(node) || isLibraryCall(node)) writers.push(node);
    noteMembers(node);
    if (node.kind === ts.SyntaxKind.ImportKeyword) {
      use.states.push({
        name: "an imported module",
        kind: "object",
        isAssigned: false,
        isWritten: true,
        node,
      });
    }
    if (ts.isIdentifier(node)) visitName(node);
    else if (ts.isPrivateIdentifier(node)) visitPrivateName(node);
    else ts.forEachChild(node, visit);
  };

  for (const root of roots) {
    if (ts.isClassLike(root)) showing.push({ node: root, owner: root });
    visitDeclaration(root, ts.getNameOfDeclaration(root)?.getText() ?? "a value", {
      isAssigned: false,
      isWritten: false,
    });
  }
  const live = listLive(mentions, new Set(roots.map(findMember)));
  use.fields = fields.map((access) => ({ ...access, isLive: live.has(findMember(access.node)) }));
  use.isWriting = writers.length > 0;
  use.isLiveWriting = writers.some((node) => live.has(findMember(node)));
  for (const shown of showing) {
    if (!live.has(findMember(shown.node))) continue;
    (isRunAtLoad(shown.node) ? use.stored : use.shown).push(shown.owner);
  }
  return use;
};

const isWritingShared = (reads: readonly NamedState[], code: StateUse) =>
  code.isWriting && reads.some((state) => state.kind !== "primitive");

/** Whether this code may change the state that the claims read. */
export const isMaybeWriting = (
  reads: readonly NamedState[],
  code: StateUse,
  isConstantFixed: boolean,
) =>
  code.states.some((state) =>
    state.kind === "primitive" ? state.isWritten : state.kind === "object" || !isConstantFixed,
  ) || isWritingShared(reads, code);

/** Whether an instance of a class may hold, or be, an object that a module holds too. */
export const isMaybeShared = (reads: readonly NamedState[], code: StateUse) =>
  code.states.some((state) => state.kind !== "primitive") || isWritingShared(reads, code);
