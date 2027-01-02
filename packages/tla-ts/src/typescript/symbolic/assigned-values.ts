import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import {
  getOutermostCast,
  isCalled,
  isCalledWithHolder,
  isConst,
  isDeclared,
  isPropertyName,
} from "./read-state";
import { getKey, isMemberAccess } from "./skipped-writes";
import {
  combineParts,
  createCollector,
  createConstant,
  createTyped,
  filterMissing,
  filterParts,
  isText,
  type Part,
  type Values,
} from "./value-parts";
import { getTypeName, isSame, type JsValue } from "./values";

const Kind = ts.SyntaxKind;

/** The value that a variable held when the prover last followed it, or none before the variable has one. */
export interface Held {
  values: readonly JsValue[];
}

export interface Program {
  checker: ts.TypeChecker;
  /** The parts of the program that the prover skipped. */
  skipped: readonly ts.Node[];
  /** Lists the uses of a name, or gives nothing where code may use it out of sight. */
  listNames: (name: string) => readonly ts.Identifier[] | undefined;
  getHeld: (symbol: ts.Symbol) => Held | undefined;
  apply: (kind: ts.SyntaxKind, left: JsValue, right: JsValue) => JsValue | undefined;
}

type ReadValues = () => Values;

interface Place {
  collected: ReturnType<typeof createCollector>;
  sources: readonly ReadValues[];
  isKnown: boolean;
}

/** What some variables can hold: each row gives one part for each variable. */
export interface Assigned {
  symbols: readonly ts.Symbol[];
  rows: readonly (readonly Part[])[];
}

interface Analysis {
  readPlace: (symbol: ts.Symbol) => Values;
  readField: (access: ts.PropertyAccessExpression | ts.ElementAccessExpression) => Values;
  solve: (read: ReadValues) => Values;
  listPartners: (symbol: ts.Symbol) => readonly ts.Symbol[];
  listWritten: (holder: ts.Identifier) => readonly string[] | undefined;
  getTogether: (symbols: readonly ts.Symbol[]) => Assigned | undefined;
}

interface FieldWrite {
  access: ts.Expression;
  key: string;
}

interface FollowedObject {
  literal: ts.ObjectLiteralExpression;
  writes: readonly FieldWrite[];
}

interface AssignedField {
  written: readonly string[];
  /** What the field can hold, or nothing where that isn't known. */
  values: readonly Part[] | undefined;
}

type Current = ReadonlyMap<ts.Symbol, Values>;

const COMPOUND_OPERATORS = new Map<ts.SyntaxKind, ts.SyntaxKind>([
  [Kind.AmpersandAmpersandEqualsToken, Kind.AmpersandAmpersandToken],
  [Kind.AmpersandEqualsToken, Kind.AmpersandToken],
  [Kind.AsteriskAsteriskEqualsToken, Kind.AsteriskAsteriskToken],
  [Kind.AsteriskEqualsToken, Kind.AsteriskToken],
  [Kind.BarBarEqualsToken, Kind.BarBarToken],
  [Kind.BarEqualsToken, Kind.BarToken],
  [Kind.CaretEqualsToken, Kind.CaretToken],
  [Kind.GreaterThanGreaterThanEqualsToken, Kind.GreaterThanGreaterThanToken],
  [Kind.GreaterThanGreaterThanGreaterThanEqualsToken, Kind.GreaterThanGreaterThanGreaterThanToken],
  [Kind.LessThanLessThanEqualsToken, Kind.LessThanLessThanToken],
  [Kind.MinusEqualsToken, Kind.MinusToken],
  [Kind.PercentEqualsToken, Kind.PercentToken],
  [Kind.PlusEqualsToken, Kind.PlusToken],
  [Kind.QuestionQuestionEqualsToken, Kind.QuestionQuestionToken],
  [Kind.SlashEqualsToken, Kind.SlashToken],
]);

const LOGICAL_OPERATORS = new Set<ts.SyntaxKind>([
  Kind.AmpersandAmpersandToken,
  Kind.BarBarToken,
  Kind.QuestionQuestionToken,
]);

const GLOBAL_CONSTANTS = new Map<string, JsValue>([
  ["Infinity", Infinity],
  ["NaN", NaN],
  ["undefined", undefined],
]);

const MOST_ROWS = 8;

const PLAIN_TYPES = new Set(["boolean", "number", "string", "undefined"]);

const isWithin = (node: ts.Node, outer: ts.Node) =>
  ts.findAncestor(node, (ancestor) => ancestor === outer) !== undefined;

const getRunner = (node: ts.Node) =>
  ts.findAncestor(
    node.parent,
    (outer) =>
      ts.isFunctionLike(outer) ||
      ts.isPropertyDeclaration(outer) ||
      ts.isClassStaticBlockDeclaration(outer),
  );

const isFieldName = (node: ts.Identifier) =>
  isPropertyName(node) ||
  ((ts.isPropertyAssignment(node.parent) ||
    ts.isClassElement(node.parent) ||
    ts.isTypeElement(node.parent)) &&
    node.parent.name === node);

const isNamingItself = (node: ts.Identifier) =>
  isDeclared(node) ||
  ((ts.isFunctionExpression(node.parent) || ts.isClassExpression(node.parent)) &&
    node.parent.name === node);

const isExported = (node: ts.Declaration) =>
  (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) !== 0;

const isPlain = (part: Part) =>
  part.kind === "range" ||
  (part.kind === "type"
    ? PLAIN_TYPES.has(part.type)
    : part.value === null || PLAIN_TYPES.has(getTypeName(part.value)));

const isSamePart = (left: Part, right: Part) =>
  left.kind === "constant" && right.kind === "constant" && isSame(left.value, right.value);

const isPatternDefault = (node: ts.BinaryExpression) =>
  (ts.isArrayLiteralExpression(node.parent) || ts.isPropertyAssignment(node.parent)) &&
  isInTarget(node.parent);

const getStatementExpression = (statement: ts.Statement) =>
  ts.isExpressionStatement(statement) ? skipCasts(statement.expression) : undefined;

const getTarget = (node: ts.Expression) => {
  const target = ts.isBinaryExpression(node)
    ? node.left
    : ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)
      ? node.operand
      : undefined;
  return target !== undefined && isInTarget(target) ? skipCasts(target) : undefined;
};

const listParameters = (code: ts.SignatureDeclaration) =>
  code.parameters.filter(
    (parameter) => !(ts.isIdentifier(parameter.name) && parameter.name.text === "this"),
  );

const isOwnCode = (member: ts.ObjectLiteralElementLike) => {
  if (ts.isMethodDeclaration(member)) return true;
  const value = ts.isPropertyAssignment(member) ? skipCasts(member.initializer) : undefined;
  return value !== undefined && (ts.isFunctionExpression(value) || ts.isArrowFunction(value));
};

const getFieldName = (property: ts.ObjectLiteralElementLike) =>
  property.name !== undefined &&
  (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))
    ? property.name.text
    : undefined;

const isSettingPrototype = (member: ts.ObjectLiteralElementLike) =>
  ts.isPropertyAssignment(member) &&
  getFieldName(member) === "__proto__" &&
  skipCasts(member.initializer).kind !== Kind.NullKeyword;

const listReceivers = (literal: ts.ObjectLiteralExpression) => {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (node.kind === Kind.ThisKeyword || node.kind === Kind.SuperKeyword) found.push(node);
    if (!ts.isFunctionLike(node) || ts.isArrowFunction(node)) ts.forEachChild(node, visit);
  };
  for (const member of literal.properties) {
    const code = ts.isPropertyAssignment(member) ? skipCasts(member.initializer) : member;
    if (isOwnCode(member) && !ts.isArrowFunction(code)) ts.forEachChild(code, visit);
  }
  return found;
};

const listReturned = (node: ts.Node): readonly ts.ReturnStatement[] => {
  const found: ts.ReturnStatement[] = [];
  const visit = (inner: ts.Node) => {
    if (ts.isReturnStatement(inner)) found.push(inner);
    else if (!ts.isFunctionLike(inner) && !ts.isClassLike(inner)) ts.forEachChild(inner, visit);
  };
  visit(node);
  return found;
};

const joinValues = (values: readonly Values[]): Values =>
  values.includes(undefined) ? undefined : values.flatMap((found) => found ?? []);

const createAnalysis = (program: Program, root: ts.Symbol | undefined): Analysis => {
  const places = new Map<ts.Symbol | ts.Node, Place>();

  const past = root === undefined ? undefined : createAnalysis(program, undefined);

  let settledCount = 0;

  const getSymbol = (node: ts.Identifier) => getValueSymbol(program.checker, node);

  const listUses = (symbol: ts.Symbol) => {
    const names = program.listNames(symbol.name);
    if (names === undefined) return undefined;
    return names.filter((node) => !isFieldName(node) && getSymbol(node) === symbol);
  };

  const combine = (kind: ts.SyntaxKind, left: Values, right: Values): Values =>
    left === undefined || right === undefined
      ? kind === Kind.PlusToken &&
        [left, right].some((parts) => parts !== undefined && isText(parts))
        ? [createTyped("string")]
        : undefined
      : joinValues(
          left.flatMap((first) =>
            right.map((second) => combineParts(kind, first, second, program.apply)),
          ),
        );

  const combineNumber = (kind: ts.SyntaxKind, values: Values, number: number): Values =>
    values &&
    joinValues(
      values.map((part) => {
        const isBig =
          (part.kind === "type" && part.type === "bigint") ||
          (part.kind === "constant" && typeof part.value === "bigint");
        const constant = createConstant(isBig ? BigInt(number) : number);
        return combineParts(kind, part, constant, program.apply);
      }),
    );

  const combineLogically = (kind: ts.SyntaxKind, left: Values, readRight: ReadValues): Values => {
    if (left === undefined) return undefined;
    const isMissing = kind === Kind.QuestionQuestionToken;
    const filter = isMissing ? filterMissing : filterParts;
    const isPassing = kind === Kind.AmpersandAmpersandToken || isMissing;
    const isRightRead = filter(left, isPassing).length > 0;
    return joinValues([filter(left, !isPassing), ...(isRightRead ? [readRight()] : [])]);
  };

  const assign = (target: ts.Node, before: Values, current?: Current): Values => {
    const outer = getOutermostCast(target);
    const user = outer.parent;
    if (ts.isPrefixUnaryExpression(user) || ts.isPostfixUnaryExpression(user)) {
      return combineNumber(Kind.MinusToken, before, user.operator === Kind.PlusPlusToken ? -1 : 1);
    }
    if (ts.isForInStatement(user)) return [createTyped("string")];
    if (ts.isBinaryExpression(user) && user.left === outer) {
      if (isPatternDefault(user)) {
        return addDefault(readPattern(user, user.parent), user.right);
      }
      const operator = user.operatorToken.kind;
      if (operator === Kind.EqualsToken) return evaluate(user.right, current);
      const kind = COMPOUND_OPERATORS.get(operator);
      if (kind === undefined) return undefined;
      return LOGICAL_OPERATORS.has(kind)
        ? combineLogically(kind, before, () => evaluate(user.right, current))
        : combine(kind, before, evaluate(user.right, current));
    }
    return readPattern(outer, user);
  };

  const addDefault = (given: Values, initial: ts.Expression | undefined): Values => {
    const isMissing = (part: Part) => part.kind === "constant" && part.value === undefined;
    return initial !== undefined && given?.some(isMissing) === true
      ? joinValues([given.filter((part) => !isMissing(part)), evaluate(initial)])
      : given;
  };

  const readPattern = (target: ts.Node, user: ts.Node): Values => {
    if (ts.isSpreadElement(user) || ts.isSpreadAssignment(user)) return [createTyped("object")];
    const isNamed =
      ts.isShorthandPropertyAssignment(user) ||
      (ts.isPropertyAssignment(user) && user.initializer === target);
    const pattern = isNamed ? getOutermostCast(user.parent) : undefined;
    const source = pattern?.parent;
    if (
      !isNamed ||
      source === undefined ||
      !ts.isBinaryExpression(source) ||
      source.left !== pattern
    ) {
      return undefined;
    }
    const value = findField(source.right, getFieldName(user));
    if (value === undefined) return undefined;
    return addDefault(
      evaluate(value),
      ts.isShorthandPropertyAssignment(user) ? user.objectAssignmentInitializer : undefined,
    );
  };

  const findField = (value: ts.Expression, name: string | undefined) => {
    const literal = skipCasts(value);
    if (!ts.isObjectLiteralExpression(literal) || name === undefined || name === "__proto__") {
      return undefined;
    }
    const isStatic = literal.properties.every(
      (property) =>
        (ts.isPropertyAssignment(property) ||
          ts.isShorthandPropertyAssignment(property) ||
          ts.isMethodDeclaration(property)) &&
        getFieldName(property) !== undefined,
    );
    const found = literal.properties.findLast((property) => getFieldName(property) === name);
    if (!isStatic || found === undefined) return undefined;
    return ts.isPropertyAssignment(found)
      ? found.initializer
      : ts.isShorthandPropertyAssignment(found)
        ? found.name
        : undefined;
  };

  const getFunctionName = (code: ts.Node) => {
    if (ts.isFunctionDeclaration(code)) return isExported(code) ? undefined : code.name;
    const declaration = getOutermostCast(code).parent;
    return ts.isVariableDeclaration(declaration) &&
      isConst(declaration) &&
      !isExported(declaration) &&
      ts.isIdentifier(declaration.name)
      ? declaration.name
      : undefined;
  };

  const listOtherUses = (name: ts.Identifier | undefined) => {
    const symbol = name && getSymbol(name);
    const uses = symbol && listUses(symbol);
    return uses && uses.filter((node) => node !== name);
  };

  const listFunctionUses = (code: ts.Node) => listOtherUses(getFunctionName(code));

  const listCallees = (code: ts.Node) => {
    const inner = ts.isFunctionExpression(code) && code.name ? listOtherUses(code.name) : [];
    const outer = isCalled(getOutermostCast(code)) ? [code] : listFunctionUses(code);
    return inner && outer && [...inner, ...outer];
  };

  const isNeverRun = (code: ts.Node) => {
    const uses = listFunctionUses(code);
    return uses !== undefined && uses.every((node) => isWithin(node, code));
  };

  const getFunction = (callee: ts.Expression) => {
    const value = skipCasts(callee);
    if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return value;
    const declaration = ts.isIdentifier(value) ? getSymbol(value)?.valueDeclaration : undefined;
    if (declaration === undefined) return undefined;
    if (ts.isFunctionDeclaration(declaration)) {
      const symbol = declaration.name && getSymbol(declaration.name);
      const isFixed = symbol && listUses(symbol)?.every((node) => !isInTarget(node));
      return isFixed === true ? declaration : undefined;
    }
    const held =
      ts.isVariableDeclaration(declaration) && isConst(declaration) && declaration.initializer
        ? skipCasts(declaration.initializer)
        : undefined;
    return held !== undefined && (ts.isArrowFunction(held) || ts.isFunctionExpression(held))
      ? held
      : undefined;
  };

  const readArgument = (args: readonly ts.Expression[], index: number): Values =>
    args.slice(0, index + 1).some(ts.isSpreadElement)
      ? undefined
      : index < args.length
        ? evaluate(args[index])
        : [createConstant(undefined)];

  const readGiven = (callee: ts.Node, index: number): Values => {
    const outer = getOutermostCast(callee);
    const user = outer.parent;
    if (ts.isCallExpression(user) && user.expression === outer) {
      return readArgument(user.arguments, index);
    }
    const isBinding = isMemberAccess(user) && getKey(user) === "bind" && isCalled(user);
    const call = user.parent;
    return isBinding && ts.isCallExpression(call) && call.arguments.length > index + 1
      ? readArgument(call.arguments, index + 1)
      : undefined;
  };

  const readParameter = (parameter: ts.ParameterDeclaration): Values => {
    const code = parameter.parent;
    if (parameter.dotDotDotToken !== undefined) return [createTyped("object")];
    const index = listParameters(code).indexOf(parameter);
    const callees = listCallees(code);
    const given = callees && joinValues(callees.map((callee) => readGiven(callee, index)));
    return addDefault(given, parameter.initializer);
  };

  const readDeclaration = (node: ts.Identifier): Values => {
    const declaration = node.parent;
    if (ts.isParameter(declaration)) return readParameter(declaration);
    if (ts.isFunctionLike(declaration) || ts.isClassLike(declaration)) {
      return [createTyped("function")];
    }
    if (!ts.isVariableDeclaration(declaration)) return undefined;
    const list = declaration.parent;
    if (ts.isCatchClause(list)) {
      const first = list.parent.tryBlock.statements[0];
      return first !== undefined && ts.isThrowStatement(first) && isLiteral(first.expression)
        ? evaluate(first.expression)
        : undefined;
    }
    if (ts.isForInStatement(list.parent)) return [createTyped("string")];
    if (ts.isForOfStatement(list.parent)) return undefined;
    const isStartingEmpty = (list.flags & ts.NodeFlags.BlockScoped) === 0;
    return joinValues([
      declaration.initializer === undefined || isStartingEmpty ? [createConstant(undefined)] : [],
      declaration.initializer === undefined ? [] : evaluate(declaration.initializer),
    ]);
  };

  const isLiteral = (value: ts.Expression) => {
    const node = skipCasts(value);
    return (
      ts.isLiteralExpression(node) ||
      node.kind === Kind.TrueKeyword ||
      node.kind === Kind.FalseKeyword ||
      node.kind === Kind.NullKeyword
    );
  };

  const isQuiet = (value: ts.Expression, symbols: readonly ts.Symbol[]): boolean => {
    const node = skipCasts(value);
    if (ts.isIdentifier(node)) {
      const found = getSymbol(node);
      return (found !== undefined && symbols.includes(found)) || isGlobalConstant(node, found);
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      return (
        operator !== Kind.InKeyword &&
        operator !== Kind.InstanceOfKeyword &&
        !isInTarget(node.left) &&
        isQuiet(node.left, symbols) &&
        isQuiet(node.right, symbols)
      );
    }
    if (ts.isPrefixUnaryExpression(node)) {
      return !isInTarget(node.operand) && isQuiet(node.operand, symbols);
    }
    return isLiteral(node) && !ts.isBigIntLiteral(node);
  };

  const isGlobalConstant = (node: ts.Identifier, symbol: ts.Symbol | undefined) =>
    GLOBAL_CONSTANTS.has(node.text) &&
    (symbol?.declarations ?? []).every(
      (declaration) => declaration.getSourceFile().isDeclarationFile,
    );

  const getSequence = (code: ts.Node | undefined, symbols: readonly ts.Symbol[]) => {
    if (code === undefined || !("body" in code) || !ts.isFunctionLike(code)) return undefined;
    if (!ts.isBlock(code.body)) return undefined;
    const targets: ts.Identifier[] = [];
    for (const statement of code.body.statements) {
      const expression = getStatementExpression(statement);
      const target = expression && getTarget(expression);
      if (expression === undefined || target === undefined || !ts.isIdentifier(target)) {
        return undefined;
      }
      const symbol = getSymbol(target);
      const isOwn = symbol !== undefined && symbols.includes(symbol);
      const isSafe = !ts.isBinaryExpression(expression) || isQuiet(expression.right, symbols);
      if (!isOwn || !isSafe) return undefined;
      targets.push(target);
    }
    return targets;
  };

  const runSequence = (targets: readonly ts.Identifier[], symbol: ts.Symbol): Values => {
    const passed: Values[] = [readPlace(symbol)];
    for (const target of targets) {
      const values = passed[passed.length - 1];
      passed.push(assign(target, values, new Map([[symbol, values]])));
    }
    const isSafe = passed.every((values) => values?.every(isPlain) === true);
    return isSafe ? passed[passed.length - 1] : joinValues(passed);
  };

  const listTargets = (symbol: ts.Symbol) => listUses(symbol)?.filter(isInTarget);

  const listPartners = (symbol: ts.Symbol) => {
    const partners = new Set([symbol]);
    for (const partner of partners) {
      for (const target of listTargets(partner) ?? []) {
        const runner = getRunner(target);
        if (runner === undefined || !("body" in runner) || !runner.body) continue;
        for (const statement of ts.isBlock(runner.body) ? runner.body.statements : []) {
          const expression = getStatementExpression(statement);
          const changed = expression && getTarget(expression);
          const found = changed && ts.isIdentifier(changed) ? getSymbol(changed) : undefined;
          if (found !== undefined) partners.add(found);
        }
      }
    }
    return [...partners];
  };

  const readStart = (symbol: ts.Symbol): readonly JsValue[] => {
    const declaration = symbol.valueDeclaration;
    if (declaration === undefined || !ts.isVariableDeclaration(declaration)) return [];
    if (declaration.initializer === undefined) return [undefined];
    const initial = skipCasts(declaration.initializer);
    const found = ts.isIdentifier(initial) ? getSymbol(initial) : undefined;
    const isFixed = found !== undefined && listTargets(found)?.length === 0;
    const values = isFixed
      ? (program.getHeld(found)?.values ?? [])
      : isLiteral(initial)
        ? (evaluate(initial) ?? []).flatMap((part) =>
            part.kind === "constant" ? [part.value] : [],
          )
        : [];
    return values.filter((value) => isPlain(createConstant(value)));
  };

  const isStartingTogether = (symbols: readonly ts.Symbol[]) => {
    const statements = symbols.map(
      (symbol) =>
        symbol.valueDeclaration && ts.findAncestor(symbol.valueDeclaration, ts.isStatement),
    );
    const block = statements[0]?.parent;
    if (block === undefined || !ts.isBlock(block)) return false;
    const indexes = statements.map((statement) =>
      statement === undefined ? -1 : block.statements.indexOf(statement),
    );
    const between = block.statements.slice(Math.min(...indexes), Math.max(...indexes) + 1);
    return (
      !indexes.includes(-1) &&
      between.every(
        (statement) =>
          ts.isVariableStatement(statement) &&
          (statement.declarationList.flags & ts.NodeFlags.BlockScoped) !== 0 &&
          statement.declarationList.declarations.every((declaration) => {
            const initial = declaration.initializer && skipCasts(declaration.initializer);
            return (
              ts.isIdentifier(declaration.name) &&
              (initial === undefined || ts.isIdentifier(initial) || isLiteral(initial))
            );
          }),
      )
    );
  };

  const getTogether = (symbols: readonly ts.Symbol[]): Assigned | undefined => {
    const starts = symbols.map(readStart);
    const sequences = new Set<readonly ts.Identifier[]>();
    const runners = new Set<ts.Node>();
    for (const symbol of symbols) {
      const targets = listTargets(symbol);
      if (targets === undefined || listSources(symbol) === undefined) return undefined;
      for (const target of targets) {
        const runner = getRunner(target);
        if (runner !== undefined && runners.has(runner)) continue;
        const sequence = getSequence(runner, symbols);
        if (sequence?.includes(target) !== true) return undefined;
        if (runner !== undefined) runners.add(runner);
        sequences.add(sequence);
      }
    }
    if (starts.some((values) => values.length !== 1) || !isStartingTogether(symbols)) {
      return undefined;
    }
    const rows = [starts.map((values) => createConstant(values[0]))];
    for (const row of rows) {
      for (const sequence of sequences) {
        const current = new Map(symbols.map((symbol, index) => [symbol, [row[index]]]));
        for (const target of sequence) {
          const symbol = getSymbol(target);
          const before = symbol && current.get(symbol);
          const after = before && assign(target, before, current);
          if (symbol === undefined || after?.length !== 1 || !after.every(isPlain))
            return undefined;
          current.set(symbol, [after[0]]);
        }
        const next = symbols.flatMap((symbol) => current.get(symbol) ?? []);
        const isKnown = rows.some((known) =>
          known.every((part, index) => isSamePart(part, next[index])),
        );
        if (!isKnown) rows.push(next);
        if (rows.length > MOST_ROWS) return undefined;
      }
    }
    return { symbols, rows };
  };

  const listSources = (symbol: ts.Symbol): readonly ReadValues[] | undefined => {
    const uses = listUses(symbol);
    const first = uses?.find(isNamingItself);
    const isHidden = symbol.declarations?.some(
      (declaration) =>
        ts.findAncestor(declaration, ts.isModuleBlock) !== undefined && isExported(declaration),
    );
    if (uses === undefined || first === undefined || isHidden !== false) return undefined;
    const isFollowed = symbol === root || !uses.some(isInTarget);
    const held = isFollowed ? program.getHeld(symbol) : undefined;
    const sources: ReadValues[] = [];
    if (held !== undefined) sources.push(() => held.values.map(createConstant));
    for (const node of uses) {
      const isNaming = isNamingItself(node);
      if (!isNaming && !isInTarget(node)) continue;
      const runner = getRunner(isNaming ? node.parent : node);
      const isApart = runner !== undefined && runner !== getRunner(first.parent);
      const isMaybeRun = isApart
        ? !isNeverRun(runner)
        : held === undefined || program.skipped.some((part) => isWithin(node, part));
      if (!isMaybeRun) continue;
      if (isNaming) {
        sources.push(() => readDeclaration(node));
        continue;
      }
      const sequence = isApart ? getSequence(runner, [symbol]) : undefined;
      if (sequence?.includes(node) !== true) {
        sources.push(() => assign(node, readPlace(symbol)));
      } else if (sequence[0] === node) sources.push(() => runSequence(sequence, symbol));
    }
    return sources;
  };

  const followObject = (symbol: ts.Symbol): FollowedObject | undefined => {
    const declaration = symbol.valueDeclaration;
    if (
      declaration === undefined ||
      !ts.isVariableDeclaration(declaration) ||
      !isConst(declaration) ||
      isExported(declaration) ||
      declaration.initializer === undefined
    ) {
      return undefined;
    }
    const literal = skipCasts(declaration.initializer);
    const uses = listUses(symbol);
    if (
      !ts.isObjectLiteralExpression(literal) ||
      uses === undefined ||
      literal.properties.some(isSettingPrototype)
    ) {
      return undefined;
    }
    const called = new Set<string>();
    const writes: FieldWrite[] = [];
    for (const node of [...uses, ...listReceivers(literal)]) {
      if (node === declaration.name) continue;
      const access = getOutermostCast(node).parent;
      const key = isMemberAccess(access) ? getKey(access) : undefined;
      const outer = getOutermostCast(access);
      if (
        !isMemberAccess(access) ||
        skipCasts(access.expression) !== node ||
        key === undefined ||
        key === "__proto__" ||
        node.kind === Kind.SuperKeyword ||
        ts.isDeleteExpression(outer.parent)
      ) {
        return undefined;
      }
      if (isCalledWithHolder(outer)) called.add(key);
      if (isInTarget(access)) writes.push({ access, key });
    }
    const isFollowed = [...called].every((key) => {
      const member = literal.properties.findLast((property) => getFieldName(property) === key);
      return (
        member !== undefined && isOwnCode(member) && writes.every((write) => write.key !== key)
      );
    });
    return isFollowed ? { literal, writes } : undefined;
  };

  const listFieldSources = (
    symbol: ts.Symbol,
    initial: ts.Expression,
    name: string,
  ): readonly ReadValues[] | undefined => {
    const followed = followObject(symbol);
    if (followed === undefined) return undefined;
    const sources: ReadValues[] = [() => evaluate(initial)];
    for (const write of followed.writes) {
      if (write.key !== name) continue;
      sources.push(() => assign(write.access, places.get(initial)?.collected.list()));
    }
    return sources;
  };

  const listWritten = (holder: ts.Identifier) => {
    const symbol = getSymbol(holder);
    const followed = symbol && followObject(symbol);
    if (followed === undefined) return undefined;
    const names = new Set(followed.writes.map((write) => write.key));
    return [...names].every((name) => findField(followed.literal, name) !== undefined)
      ? [...names]
      : undefined;
  };

  const listResults = (code: ts.Node): readonly ReadValues[] | undefined => {
    if (!ts.isFunctionLike(code) || !("body" in code) || code.body === undefined) return undefined;
    const isPlainCode =
      (ts.getCombinedModifierFlags(code) & ts.ModifierFlags.Async) === 0 &&
      !("asteriskToken" in code && code.asteriskToken !== undefined);
    if (!isPlainCode) return undefined;
    const body = code.body;
    if (!ts.isBlock(body)) return [() => evaluate(body)];
    const last = body.statements.at(-1);
    const returned = listReturned(body);
    return [
      ...returned.map(
        (part) => () =>
          part.expression === undefined ? [createConstant(undefined)] : evaluate(part.expression),
      ),
      ...(last !== undefined && ts.isReturnStatement(last)
        ? []
        : [() => [createConstant(undefined)]]),
    ];
  };

  const addPlace = (key: ts.Symbol | ts.Node, sources: readonly ReadValues[] | undefined) => {
    const place = {
      collected: createCollector(),
      sources: sources ?? [],
      isKnown: sources !== undefined,
    };
    places.set(key, place);
    return place;
  };

  const listKnown = (place: Place) => (place.isKnown ? place.collected.list() : undefined);

  const readPlace = (symbol: ts.Symbol): Values =>
    past !== undefined && symbol !== root
      ? past.solve(() => past.readPlace(symbol))
      : listKnown(places.get(symbol) ?? addPlace(symbol, listSources(symbol)));

  const readField = (access: ts.PropertyAccessExpression | ts.ElementAccessExpression): Values => {
    if (past !== undefined) return past.solve(() => past.readField(access));
    const holder = skipCasts(access.expression);
    const symbol = ts.isIdentifier(holder) ? getSymbol(holder) : undefined;
    const name = getKey(access);
    const declaration = symbol?.valueDeclaration;
    if (symbol === undefined || declaration === undefined || name === undefined) return undefined;
    const initial =
      ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined
        ? findField(declaration.initializer, name)
        : undefined;
    if (initial === undefined) return undefined;
    return listKnown(
      places.get(initial) ?? addPlace(initial, listFieldSources(symbol, initial, name)),
    );
  };

  const readResult = (call: ts.CallExpression): Values => {
    const code = getFunction(call.expression);
    if (code === undefined) return undefined;
    return listKnown(places.get(code) ?? addPlace(code, listResults(code)));
  };

  const readTemplate = (node: ts.TemplateExpression, current: Current | undefined): Values => {
    let text: Values = [createConstant(node.head.text)];
    for (const span of node.templateSpans) {
      text = combine(Kind.PlusToken, text, evaluate(span.expression, current));
      text = combine(Kind.PlusToken, text, [createConstant(span.literal.text)]);
    }
    return text ?? [createTyped("string")];
  };

  const evaluatePrefix = (node: ts.PrefixUnaryExpression, current: Current | undefined): Values => {
    const values = evaluate(node.operand, current);
    if (node.operator === Kind.PlusPlusToken) return combineNumber(Kind.MinusToken, values, -1);
    if (node.operator === Kind.MinusMinusToken) return combineNumber(Kind.MinusToken, values, 1);
    if (node.operator === Kind.PlusToken) {
      return combine(Kind.MinusToken, values, [createConstant(0)]);
    }
    if (node.operator === Kind.MinusToken) {
      return combineNumber(Kind.AsteriskToken, values, -1);
    }
    if (node.operator === Kind.TildeToken) {
      return combineNumber(Kind.CaretToken, values, -1);
    }
    if (values === undefined) return [createTyped("boolean")];
    return [true, false].flatMap((isKept) =>
      filterParts(values, isKept).length > 0 ? [createConstant(!isKept)] : [],
    );
  };

  const evaluateBinary = (node: ts.BinaryExpression, current: Current | undefined): Values => {
    const operator = node.operatorToken.kind;
    const readRight = () => evaluate(node.right, current);
    if (operator === Kind.CommaToken) return readRight();
    if (isInTarget(node.left)) {
      const target = skipCasts(node.left);
      const isPattern = ts.isObjectLiteralExpression(target) || ts.isArrayLiteralExpression(target);
      return operator === Kind.EqualsToken
        ? readRight()
        : isPattern
          ? undefined
          : assign(target, evaluate(target, current), current);
    }
    const left = evaluate(node.left, current);
    return LOGICAL_OPERATORS.has(operator)
      ? combineLogically(operator, left, readRight)
      : combine(operator, left, readRight());
  };

  const evaluate = (value: ts.Expression, current?: Current): Values => {
    const node = skipCasts(value);
    if (ts.isNumericLiteral(node)) return [createConstant(Number(node.text))];
    if (ts.isBigIntLiteral(node)) return [createConstant(BigInt(node.text.slice(0, -1)))];
    if (ts.isStringLiteralLike(node)) return [createConstant(node.text)];
    if (node.kind === Kind.TrueKeyword) return [createConstant(true)];
    if (node.kind === Kind.FalseKeyword) return [createConstant(false)];
    if (node.kind === Kind.NullKeyword) return [createConstant(null)];
    if (ts.isTemplateExpression(node)) return readTemplate(node, current);
    if (ts.isIdentifier(node)) {
      const symbol = getSymbol(node);
      if (isGlobalConstant(node, symbol)) return [createConstant(GLOBAL_CONSTANTS.get(node.text))];
      if (symbol === undefined) return undefined;
      return current?.has(symbol) === true ? current.get(symbol) : readPlace(symbol);
    }
    if (ts.isPrefixUnaryExpression(node)) return evaluatePrefix(node, current);
    if (ts.isPostfixUnaryExpression(node)) {
      return combineNumber(Kind.MinusToken, evaluate(node.operand, current), 0);
    }
    if (ts.isVoidExpression(node)) return [createConstant(undefined)];
    if (ts.isTypeOfExpression(node)) return [createTyped("string")];
    if (ts.isDeleteExpression(node)) return [createTyped("boolean")];
    if (ts.isBinaryExpression(node)) return evaluateBinary(node, current);
    if (ts.isConditionalExpression(node)) {
      return joinValues([evaluate(node.whenTrue, current), evaluate(node.whenFalse, current)]);
    }
    if (ts.isCallExpression(node)) return readResult(node);
    if (isMemberAccess(node)) return readField(node);
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return [createTyped("function")];
    return ts.isObjectLiteralExpression(node) ||
      ts.isArrayLiteralExpression(node) ||
      ts.isRegularExpressionLiteral(node)
      ? [createTyped("object")]
      : undefined;
  };

  const solve = (read: ReadValues): Values => {
    const first = read();
    if (first === undefined || places.size === settledCount) return first;
    for (let isChanging = true; isChanging;) {
      isChanging = false;
      for (const place of places.values()) {
        const before = places.size;
        for (const readSource of place.isKnown ? place.sources : []) {
          const found = readSource();
          if (found === undefined) {
            place.isKnown = false;
            isChanging = true;
            break;
          }
          for (const part of found) isChanging = place.collected.add(part) || isChanging;
        }
        isChanging ||= places.size > before;
      }
    }
    settledCount = places.size;
    return read();
  };

  return { readPlace, readField, solve, listPartners, listWritten, getTogether };
};

/** Gets what a field of a local object can hold, and the names of all its fields that code sets. */
export const getAssignedField = (
  holder: ts.Identifier,
  access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  program: Program,
): AssignedField | undefined => {
  const analysis = createAnalysis(program, undefined);
  const written = analysis.listWritten(holder);
  return written && { written, values: analysis.solve(() => analysis.readField(access)) };
};

/** Gets what a variable can hold once code that isn't followed has run any of its assignments, in any order and however often, or nothing where a value isn't known. Variables that only change together come together. */
export const getAssigned = (used: ts.Identifier, program: Program): Assigned | undefined => {
  const root = getValueSymbol(program.checker, used);
  if (root === undefined) return undefined;
  const analysis = createAnalysis(program, root);
  const partners = analysis.listPartners(root);
  const together = partners.length > 1 ? analysis.getTogether(partners) : undefined;
  if (together !== undefined) return together;
  const values = analysis.solve(() => analysis.readPlace(root));
  return values && { symbols: [root], rows: values.map((part) => [part]) };
};
