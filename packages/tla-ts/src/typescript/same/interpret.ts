import ts from "@typescript/typescript6";
import { getPresent } from "../../get-present";
import { isModuleFile, isPlain, skipCasts, type FunctionNode } from "../context";
import { BUILTIN_FUNCTIONS, createBuiltins, ERROR_NAMES, STATIC_OWNERS } from "./builtins";
import type { Loops } from "./loops";
import { joinStates, type Machine } from "./machine";
import { createOperators } from "./operators";
import type { Term } from "./terms";
import { getSymbol, isAssignment, isExported, isOnlyRead, isReassigned } from "./top-level";
import { chooseValue, type HeapObject, type Property, type Scope, type Value } from "./values";

const Kind = ts.SyntaxKind;

const GLOBAL_NUMBERS = new Map([
  ["Infinity", Infinity],
  ["NaN", NaN],
]);

const COMPOUND_OPERATORS = new Map<ts.SyntaxKind, ts.SyntaxKind>([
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
]);

const LOGICAL_ASSIGNMENTS = new Map<ts.SyntaxKind, ts.SyntaxKind>([
  [Kind.AmpersandAmpersandEqualsToken, Kind.AmpersandAmpersandToken],
  [Kind.BarBarEqualsToken, Kind.BarBarToken],
  [Kind.QuestionQuestionEqualsToken, Kind.QuestionQuestionToken],
]);

const LOGICAL_OPERATORS = new Set(LOGICAL_ASSIGNMENTS.values());

export const isPlainKey = (key: string) => !/^\d+$/.test(key) && key !== "__proto__";

const isInherited = (key: string) => key in Object.prototype;

export const createInterpreter = (machine: Machine, loops: Loops, checker: ts.TypeChecker) => {
  const terms = machine.terms;
  const operators = createOperators(machine);
  const calls: FunctionNode[] = [];
  const globals: Scope = { cells: new Map(), parent: undefined };

  const findCell = (symbol: ts.Symbol, scope: Scope): number | undefined => {
    for (let inner: Scope | undefined = scope; inner !== undefined; inner = inner.parent) {
      const cell = inner.cells.get(symbol);
      if (cell !== undefined) return cell;
    }
    return undefined;
  };

  const refuse = (node: ts.Node) =>
    machine.stop(node, `it doesn't model ${node.getText().split("\n", 1)[0]}`);

  const callValue = (callee: Value, given: readonly Value[], node: ts.Node): Value =>
    machine.split(callee, (item) =>
      item.kind === "function"
        ? callFunction(item.node, item.scope, given, node)
        : item.kind === "builtin"
          ? builtins.callFunction(item.name, given, node)
          : refuse(node),
    );

  const builtins = createBuiltins(machine, operators, loops, callValue);

  const callFunction = (
    node: FunctionNode,
    parent: Scope,
    given: readonly Value[],
    caller: ts.Node,
  ): Value => {
    const body = node.body;
    if (body === undefined || !isPlain(node)) {
      return machine.stop(caller, "it doesn't model async functions and generators");
    }
    if (calls.includes(node)) return machine.stop(caller, "it doesn't model recursion");
    calls.push(node);
    const scope: Scope = { cells: new Map(), parent };
    const value = machine.join("return", undefined, () => {
      for (const [index, parameter] of node.parameters.entries()) {
        const isThis = ts.isIdentifier(parameter.name) && parameter.name.text === "this";
        if (isThis || parameter.dotDotDotToken !== undefined) return refuse(parameter);
        bind(
          parameter.name,
          withDefault(given[index] ?? machine.UNDEFINED, parameter.initializer, scope),
          scope,
        );
      }
      if (!ts.isBlock(body)) return evaluate(body, scope);
      runBlock(body.statements, scope);
      return machine.UNDEFINED;
    });
    calls.pop();
    return value;
  };

  const withDefault = (value: Value, initializer: ts.Expression | undefined, scope: Scope) =>
    initializer === undefined
      ? value
      : machine.split(value, (item) =>
          item.kind === "undefined" ? evaluate(initializer, scope) : machine.toValue(item),
        );

  const declare = (name: ts.Identifier, value: Value, scope: Scope) => {
    const symbol = getPresent(checker.getSymbolAtLocation(name));
    const cell = scope.cells.get(symbol);
    if (cell === undefined) scope.cells.set(symbol, machine.createCell(value));
    else machine.writeCell(cell, value);
  };

  const bind = (name: ts.BindingName, value: Value, scope: Scope) => {
    if (machine.isDead()) return;
    if (ts.isIdentifier(name)) {
      declare(name, value, scope);
      return;
    }
    if (ts.isArrayBindingPattern(name)) {
      refuse(name);
      return;
    }
    machine.when(operators.isNullish(value), () => refuse(name));
    const keys: string[] = [];
    for (const element of name.elements) {
      const key = element.propertyName ?? element.name;
      if (element.dotDotDotToken !== undefined) {
        bind(element.name, copyObject(value, keys, name), scope);
        continue;
      }
      if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) {
        refuse(element);
        return;
      }
      keys.push(key.text);
      bind(
        element.name,
        withDefault(readProperty(value, key.text, element), element.initializer, scope),
        scope,
      );
    }
  };

  const readTableProperty = (object: HeapObject, key: string, node: ts.Node): Value => {
    if (object.kind === "error") {
      if (key === "message") return object.message;
      return key === "name" ? operators.string(object.name) : refuse(node);
    }
    if (object.kind === "array") return refuse(node);
    const found = object.properties.filter((property) => property.key === key);
    const run = (index: number): Value => {
      if (index === found.length) {
        const isKnown = object.origin === undefined || found.length > 0;
        return isKnown && !isInherited(key)
          ? machine.UNDEFINED
          : machine.stop(node, `it doesn't model a property that a type leaves out: ${key}`);
      }
      return machine.branch(
        found[index].present,
        () => found[index].value,
        () => run(index + 1),
      );
    };
    if (object.origin !== undefined) machine.assumptions.add("plain");
    return run(0);
  };

  const readProperty = (value: Value, key: string, node: ts.Node): Value =>
    machine.split(value, (item) => {
      if (item.kind === "undefined" || item.kind === "null") {
        return machine.stop(
          node,
          `it doesn't model the TypeError that Node throws for ${node.getText()}`,
        );
      }
      if (item.kind === "string" && key === "length") {
        return operators.primitive(
          "number",
          terms.apply("toFloat", terms.apply("getLength", item.term)),
        );
      }
      if (item.kind !== "reference") return refuse(node);
      const object = machine.getObject(item.id);
      return object.kind === "array" && key === "length"
        ? builtins.getLength(item.id, node)
        : readTableProperty(object, key, node);
    });

  const listProperties = (value: Value, node: ts.Node) => {
    let listed: readonly Property[] = [];
    machine.split(value, (item) => {
      const isObject =
        item.kind === "reference" || item.kind === "function" || item.kind === "builtin";
      if (!isObject && item.kind !== "string") return machine.UNDEFINED;
      const object = item.kind === "reference" ? machine.getObject(item.id) : undefined;
      if (object?.kind !== "record") return refuse(node);
      if (object.origin !== undefined) {
        machine.assumptions.add("plain");
        machine.assumptions.add("declared");
      }
      const guard = terms.or(
        ...value.filter((entry) => entry.item === item).map((entry) => entry.guard),
      );
      listed = [
        ...listed,
        ...object.properties.map((property) => ({
          ...property,
          present: terms.and(guard, property.present),
        })),
      ];
      return machine.UNDEFINED;
    });
    return listed;
  };

  const setProperty = (properties: readonly Property[], added: Property): readonly Property[] => {
    const isThere = terms.or(
      ...properties
        .filter((property) => property.key === added.key)
        .map((property) => property.present),
    );
    const present = terms.and(added.present, terms.not(isThere));
    return [
      ...properties.map((property) =>
        property.key === added.key
          ? {
              ...property,
              value: chooseValue(terms, added.present, added.value, property.value),
            }
          : property,
      ),
      ...(present === terms.FALSE ? [] : [{ ...added, present }]),
    ];
  };

  const createRecord = (properties: readonly Property[]) =>
    machine.toValue(machine.addMade({ kind: "record", properties }));

  const copyObject = (value: Value, leftOut: readonly string[], node: ts.Node) =>
    createRecord(listProperties(value, node).filter((property) => !leftOut.includes(property.key)));

  const writeProperty = (target: Value, key: string, value: Value, node: ts.Node) => {
    machine.split(target, (item) => {
      const object = item.kind === "reference" ? machine.getObject(item.id) : undefined;
      if (item.kind !== "reference" || object?.kind !== "record" || !isPlainKey(key)) {
        return refuse(node);
      }
      const refusal = machine.getChangeRefusal(item.id, value);
      if (refusal !== undefined) return machine.stop(node, refusal);
      machine.setObject(item.id, {
        ...object,
        properties: setProperty(object.properties, { key, present: terms.TRUE, value }),
      });
      return machine.UNDEFINED;
    });
  };

  const isPrimitiveValue = (value: Value) =>
    value.every((entry) => entry.item.kind !== "reference" && entry.item.kind !== "function");

  const holdsPrimitives = (value: Value) =>
    value.every((entry) => {
      if (entry.item.kind !== "reference") return false;
      const object = machine.getObject(entry.item.id);
      return object.kind === "record"
        ? object.properties.every((property) => isPrimitiveValue(property.value))
        : object.kind === "array" &&
            object.parts.every((part) => part.kind === "element" && isPrimitiveValue(part.value));
    });

  const readTopLevel = (symbol: ts.Symbol, node: ts.Identifier): Value => {
    if ((symbol.flags & ts.SymbolFlags.Alias) !== 0) {
      return machine.stop(node, `it doesn't model ${node.text}, which another file declares, yet`);
    }
    const declaration = symbol.valueDeclaration;
    if (declaration === undefined || declaration.getSourceFile().isDeclarationFile) {
      return refuse(node);
    }
    const file = declaration.getSourceFile();
    const stopForScript = () =>
      machine.stop(
        node,
        `it doesn't model ${node.text}, which another script can change, because its file has no import or export`,
      );
    if (ts.isFunctionDeclaration(declaration)) {
      if (!isModuleFile(file)) return stopForScript();
      return symbol.declarations?.length === 1 && !isReassigned(checker, symbol, file)
        ? machine.toValue({ kind: "function", node: declaration, scope: globals })
        : refuse(node);
    }
    if (
      !ts.isVariableDeclaration(declaration) ||
      !ts.isIdentifier(declaration.name) ||
      declaration.initializer === undefined
    ) {
      return refuse(node);
    }
    if (!isConstant(symbol)) {
      return machine.stop(
        node,
        `it doesn't model ${node.text}, a top-level variable that can change`,
      );
    }
    const initializer = skipCasts(declaration.initializer);
    if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) {
      return machine.toValue({ kind: "function", node: initializer, scope: globals });
    }
    const value = evaluate(initializer, globals);
    if (isPrimitiveValue(value)) return value;
    if (!isModuleFile(file)) return stopForScript();
    return holdsPrimitives(value) &&
      !isExported(checker, symbol, file) &&
      isOnlyRead(checker, symbol, declaration)
      ? value
      : machine.stop(node, `it doesn't model ${node.text}, a top-level object that can change`);
  };

  const readCell = (node: ts.Identifier, cell: number) =>
    machine.split(machine.readCell(cell), (item) =>
      item.kind === "uninitialized"
        ? machine.stop(node, `it doesn't model using ${node.text} before its declaration`)
        : machine.toValue(item),
    );

  const readIdentifier = (node: ts.Identifier, scope: Scope): Value => {
    const symbol = getSymbol(checker, node);
    if (symbol === undefined) return refuse(node);
    const cell = findCell(symbol, scope);
    if (cell !== undefined) return readCell(node, cell);
    if (symbol.declarations === undefined || symbol.declarations.length === 0) {
      return node.text === "undefined" ? machine.UNDEFINED : refuse(node);
    }
    if (!isGlobal(symbol)) return readTopLevel(symbol, node);
    const constant = GLOBAL_NUMBERS.get(node.text);
    if (constant !== undefined) return operators.number(constant);
    return BUILTIN_FUNCTIONS.has(node.text)
      ? machine.toValue({ kind: "builtin", name: node.text })
      : refuse(node);
  };

  const isConstant = (symbol: ts.Symbol | undefined) =>
    symbol?.valueDeclaration !== undefined &&
    (ts.getCombinedNodeFlags(symbol.valueDeclaration) & ts.NodeFlags.BlockScoped) ===
      ts.NodeFlags.Const;

  const isModelled = (list: ts.VariableDeclarationList) => {
    const kind = list.flags & ts.NodeFlags.BlockScoped;
    return kind === ts.NodeFlags.Const || kind === ts.NodeFlags.Let;
  };

  const isGlobal = (symbol: ts.Symbol) =>
    symbol.declarations !== undefined &&
    symbol.declarations.every((declaration) => declaration.getSourceFile().isDeclarationFile);

  const getGlobalName = (node: ts.Expression) => {
    if (!ts.isIdentifier(node)) return undefined;
    const symbol = checker.getSymbolAtLocation(node);
    return symbol !== undefined && isGlobal(symbol) ? node.text : undefined;
  };

  const readElement = (node: ts.ElementAccessExpression, target: Value, scope: Scope): Value => {
    const index = evaluate(node.argumentExpression, scope);
    return machine.split(index, (key) => {
      if (key.kind !== "string") return refuse(node);
      if (key.term.kind === "literal") return readProperty(target, String(key.term.value), node);
      return machine.split(target, (item) => {
        const object = item.kind === "reference" ? machine.getObject(item.id) : undefined;
        if (object?.kind !== "record") return refuse(node);
        const names = [...new Set(object.properties.map((property) => property.key))];
        const run = (position: number): Value =>
          position === names.length
            ? refuse(node)
            : machine.branch(
                terms.apply("equal", key.term, terms.literal("String", names[position])),
                () => readTableProperty(object, names[position], node),
                () => run(position + 1),
              );
        return run(0);
      });
    });
  };

  const evaluateLink = (
    node: ts.PropertyAccessExpression | ts.ElementAccessExpression | ts.CallExpression,
    scope: Scope,
    chain: ts.Node,
  ): Value => {
    const evaluateInner = (inner: ts.Expression): Value =>
      ts.isOptionalChain(inner) && !ts.isNonNullChain(inner)
        ? evaluateLink(inner, scope, chain)
        : evaluate(inner, scope);
    const leave = (value: Value) => {
      if (node.questionDotToken !== undefined) {
        machine.exit("break", machine.UNDEFINED, chain, operators.isNullish(value));
      }
      return value;
    };
    if (ts.isPropertyAccessExpression(node)) {
      if (ts.isPrivateIdentifier(node.name)) return refuse(node);
      return readProperty(leave(evaluateInner(node.expression)), node.name.text, node);
    }
    if (ts.isElementAccessExpression(node)) {
      return readElement(node, leave(evaluateInner(node.expression)), scope);
    }
    const callee = ts.isParenthesizedExpression(node.expression)
      ? skipCasts(node.expression)
      : node.expression;
    const isChainEnded = callee !== node.expression && ts.isOptionalChain(callee);
    if (isChainEnded || node.arguments.some(ts.isSpreadElement)) return refuse(node);
    const evaluateArguments = () => node.arguments.map((argument) => evaluate(argument, scope));
    if (!ts.isPropertyAccessExpression(callee)) {
      const called = leave(evaluateInner(callee));
      return callValue(called, evaluateArguments(), node);
    }
    if (node.questionDotToken !== undefined) return refuse(node);
    const owner = getGlobalName(callee.expression);
    if (owner !== undefined && !GLOBAL_NUMBERS.has(owner)) {
      return STATIC_OWNERS.has(owner)
        ? builtins.callStatic(owner, callee.name.text, evaluateArguments(), node)
        : refuse(node);
    }
    const receiver = evaluateInner(callee.expression);
    if (callee.questionDotToken !== undefined) {
      machine.exit("break", machine.UNDEFINED, chain, operators.isNullish(receiver));
    }
    return callMethod(receiver, callee.name.text, evaluateArguments, node);
  };

  const callMethod = (
    receiver: Value,
    name: string,
    getGiven: () => readonly Value[],
    node: ts.CallExpression,
  ) =>
    machine.split(receiver, (item) => {
      if (item.kind === "undefined" || item.kind === "null") {
        return readProperty(machine.toValue(item), name, node.expression);
      }
      const object = item.kind === "reference" ? machine.getObject(item.id) : undefined;
      if (object?.kind !== "record") {
        return builtins.callMethod(machine.toValue(item), name, getGiven(), node);
      }
      const method = readTableProperty(object, name, node);
      return callValue(method, getGiven(), node);
    });

  const evaluateLogical = (kind: ts.SyntaxKind, left: Value, getRight: () => Value): Value => {
    const isDecided =
      kind === Kind.QuestionQuestionToken
        ? terms.not(operators.isNullish(left))
        : kind === Kind.BarBarToken
          ? operators.getTruth(left)
          : terms.not(operators.getTruth(left));
    return machine.branch(isDecided, () => machine.split(left, machine.toValue), getRight);
  };

  const isLooselyEqual = (left: Value, right: Value, node: ts.Node) =>
    machine.split(left, (leftItem) =>
      machine.split(right, (rightItem) => {
        const isLeftNullish = leftItem.kind === "undefined" || leftItem.kind === "null";
        const isRightNullish = rightItem.kind === "undefined" || rightItem.kind === "null";
        if (isLeftNullish || isRightNullish) {
          return operators.boolean(isLeftNullish && isRightNullish ? terms.TRUE : terms.FALSE);
        }
        return leftItem.kind === rightItem.kind
          ? operators.isIdentical(machine.toValue(leftItem), machine.toValue(rightItem), node)
          : refuse(node);
      }),
    );

  const negate = (value: Value) => operators.boolean(terms.not(operators.getTruth(value)));

  const evaluateBinary = (node: ts.BinaryExpression, scope: Scope): Value => {
    const kind = node.operatorToken.kind;
    if (isAssignment(kind)) return evaluateAssignment(node, scope);
    const left = evaluate(node.left, scope);
    if (LOGICAL_OPERATORS.has(kind)) {
      return evaluateLogical(kind, left, () => evaluate(node.right, scope));
    }
    const right = evaluate(node.right, scope);
    if (machine.isDead()) return machine.UNDEFINED;
    switch (kind) {
      case Kind.CommaToken:
        return right;
      case Kind.EqualsEqualsEqualsToken:
        return operators.isIdentical(left, right, node);
      case Kind.ExclamationEqualsEqualsToken:
        return negate(operators.isIdentical(left, right, node));
      case Kind.EqualsEqualsToken:
        return isLooselyEqual(left, right, node);
      case Kind.ExclamationEqualsToken:
        return negate(isLooselyEqual(left, right, node));
      case Kind.LessThanToken:
        return operators.isLess(left, right, false, node);
      case Kind.LessThanEqualsToken:
        return operators.isLess(left, right, true, node);
      case Kind.GreaterThanToken:
        return operators.isLess(right, left, false, node);
      case Kind.GreaterThanEqualsToken:
        return operators.isLess(right, left, true, node);
      default:
        return operators.applyArithmetic(kind, left, right, node);
    }
  };

  const update = (
    target: ts.Expression,
    scope: Scope,
    change: (getOld: () => Value, write: (value: Value) => void) => Value,
  ): Value => {
    const node = skipCasts(target);
    if (ts.isIdentifier(node)) {
      const symbol = getSymbol(checker, node);
      const cell = symbol === undefined ? undefined : findCell(symbol, scope);
      if (cell === undefined) {
        return machine.stop(
          node,
          `it doesn't model a change to ${node.text}, a top-level variable`,
        );
      }
      if (isConstant(symbol)) return refuse(node.parent);
      return change(
        () => readIdentifier(node, scope),
        (value) => {
          readCell(node, cell);
          if (!machine.isDead()) machine.writeCell(cell, value);
        },
      );
    }
    if (!ts.isPropertyAccessExpression(node)) return refuse(target);
    const object = evaluate(node.expression, scope);
    const key = node.name.text;
    return change(
      () => readProperty(object, key, node),
      (value) => writeProperty(object, key, value, node),
    );
  };

  const evaluateAssignment = (node: ts.BinaryExpression, scope: Scope): Value =>
    update(node.left, scope, (getOld, write) => {
      const kind = node.operatorToken.kind;
      const store = (value: Value) => {
        if (!machine.isDead()) write(value);
        return value;
      };
      if (kind === Kind.EqualsToken) return store(evaluate(node.right, scope));
      const logical = LOGICAL_ASSIGNMENTS.get(kind);
      if (logical !== undefined) {
        return evaluateLogical(logical, getOld(), () => store(evaluate(node.right, scope)));
      }
      const operator = COMPOUND_OPERATORS.get(kind);
      if (operator === undefined) return refuse(node);
      const old = getOld();
      return store(operators.applyArithmetic(operator, old, evaluate(node.right, scope), node));
    });

  const evaluateStep = (
    node: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    scope: Scope,
  ): Value =>
    update(node.operand, scope, (getOld, write) => {
      const old = operators.toNumber(getOld(), node);
      const value = operators.applyNumbers(
        node.operator === Kind.PlusPlusToken ? "add" : "subtract",
        [old, operators.number(1)],
        node,
      );
      if (!machine.isDead()) write(value);
      return ts.isPrefixUnaryExpression(node) ? value : old;
    });

  const evaluateUnary = (node: ts.PrefixUnaryExpression, scope: Scope): Value => {
    if (node.operator === Kind.PlusPlusToken || node.operator === Kind.MinusMinusToken) {
      return evaluateStep(node, scope);
    }
    const value = evaluate(node.operand, scope);
    if (node.operator === Kind.ExclamationToken) return negate(value);
    if (node.operator === Kind.MinusToken) return operators.applyNumbers("negate", [value], node);
    return node.operator === Kind.PlusToken
      ? operators.toNumber(value, node)
      : operators.applyNumbers("bitXor", [value, operators.number(-1)], node);
  };

  const evaluateObject = (node: ts.ObjectLiteralExpression, scope: Scope): Value => {
    let properties: readonly Property[] = [];
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        const listed = listProperties(evaluate(property.expression, scope), property);
        for (const added of listed) properties = setProperty(properties, added);
        continue;
      }
      if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) {
        return refuse(property);
      }
      const name = property.name;
      if ((!ts.isIdentifier(name) && !ts.isStringLiteral(name)) || !isPlainKey(name.text)) {
        return refuse(property);
      }
      const value = ts.isPropertyAssignment(property)
        ? evaluate(property.initializer, scope)
        : readIdentifier(property.name, scope);
      properties = setProperty(properties, { key: name.text, present: terms.TRUE, value });
    }
    return createRecord(properties);
  };

  const evaluateArray = (node: ts.ArrayLiteralExpression, scope: Scope): Value =>
    node.elements.some(ts.isOmittedExpression)
      ? refuse(node)
      : builtins.spread(
          node.elements.map((element) => ({
            getValue: () =>
              evaluate(ts.isSpreadElement(element) ? element.expression : element, scope),
            isSpread: ts.isSpreadElement(element),
          })),
          node,
        );

  const evaluateTemplate = (node: ts.TemplateExpression, scope: Scope): Value =>
    node.templateSpans.reduce(
      (text, span) =>
        operators.concatenate(
          operators.concatenate(text, evaluate(span.expression, scope), span),
          operators.string(span.literal.text),
          span,
        ),
      operators.string(node.head.text),
    );

  const evaluateNew = (node: ts.NewExpression | ts.CallExpression, scope: Scope): Value => {
    const name = getGlobalName(node.expression);
    return name === undefined || !ERROR_NAMES.has(name)
      ? refuse(node)
      : builtins.createError(
          name,
          (node.arguments ?? []).map((argument) => evaluate(argument, scope)),
          node,
        );
  };

  const evaluate = (node: ts.Expression, scope: Scope): Value => {
    if (machine.isDead()) return machine.UNDEFINED;
    const inner = skipCasts(node);
    if (inner !== node) return evaluate(inner, scope);
    if (ts.isNumericLiteral(node)) return operators.number(Number(node.text));
    if (ts.isStringLiteralLike(node)) return operators.string(node.text);
    if (node.kind === Kind.TrueKeyword) return operators.boolean(terms.TRUE);
    if (node.kind === Kind.FalseKeyword) return operators.boolean(terms.FALSE);
    if (node.kind === Kind.NullKeyword) return machine.toValue({ kind: "null" });
    if (ts.isIdentifier(node)) return readIdentifier(node, scope);
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      return machine.toValue({ kind: "function", node, scope });
    }
    if (ts.isPrefixUnaryExpression(node)) return evaluateUnary(node, scope);
    if (ts.isPostfixUnaryExpression(node)) return evaluateStep(node, scope);
    if (ts.isConditionalExpression(node)) {
      return machine.branch(
        operators.getTruth(evaluate(node.condition, scope)),
        () => evaluate(node.whenTrue, scope),
        () => evaluate(node.whenFalse, scope),
      );
    }
    if (ts.isTemplateExpression(node)) return evaluateTemplate(node, scope);
    if (ts.isBinaryExpression(node)) return evaluateBinary(node, scope);
    if (ts.isTypeOfExpression(node)) return operators.getTypeName(evaluate(node.expression, scope));
    if (ts.isVoidExpression(node)) {
      evaluate(node.expression, scope);
      return machine.UNDEFINED;
    }
    if (ts.isObjectLiteralExpression(node)) return evaluateObject(node, scope);
    if (ts.isArrayLiteralExpression(node)) return evaluateArray(node, scope);
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const member = checker.getSymbolAtLocation(node)?.valueDeclaration;
      const constant =
        member !== undefined && ts.isEnumMember(member)
          ? checker.getConstantValue(member)
          : undefined;
      if (typeof constant === "number") return operators.number(constant);
      if (constant !== undefined) return operators.string(constant);
    }
    if (ts.isNewExpression(node)) return evaluateNew(node, scope);
    if (ts.isCallExpression(node) && ERROR_NAMES.has(getGlobalName(node.expression) ?? "")) {
      return evaluateNew(node, scope);
    }
    return ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isCallExpression(node)
      ? machine.join("break", node, () => evaluateLink(node, scope, node))
      : refuse(node);
  };

  const runVariables = (list: ts.VariableDeclarationList, scope: Scope) => {
    for (const declaration of list.declarations) {
      const value =
        declaration.initializer === undefined
          ? machine.UNDEFINED
          : evaluate(declaration.initializer, scope);
      bind(declaration.name, value, scope);
    }
  };

  const runSwitch = (node: ts.SwitchStatement, scope: Scope) => {
    const subject = evaluate(node.expression, scope);
    const inner: Scope = { cells: new Map(), parent: scope };
    const clauses = node.caseBlock.clauses;
    declareNames(
      clauses.flatMap((clause) => [...clause.statements]),
      inner,
    );
    let isOpen: Term = terms.TRUE;
    const tests = clauses.map((clause) => {
      if (ts.isDefaultClause(clause)) return undefined;
      let test: Term = terms.FALSE;
      machine.when(isOpen, () => {
        test = operators.getTruth(
          operators.isIdentical(subject, evaluate(clause.expression, inner), clause.expression),
        );
      });
      const isMatched = terms.and(isOpen, test);
      isOpen = terms.and(isOpen, terms.not(test));
      return isMatched;
    });
    const before = machine.getState();
    const enter = (test: Term) => {
      const entered = { ...before, live: terms.and(before.live, test) };
      machine.setState(joinStates(terms, entered.live, entered, machine.getState()));
    };
    machine.join("break", node, () => {
      machine.setState({ ...before, live: terms.FALSE });
      for (const [index, clause] of clauses.entries()) {
        enter(tests[index] ?? isOpen);
        runStatements(clause.statements, inner);
      }
      if (!clauses.some(ts.isDefaultClause)) enter(isOpen);
      return machine.UNDEFINED;
    });
  };

  const getExitTarget = (node: ts.BreakOrContinueStatement) =>
    ts.findAncestor(
      node.parent,
      (parent) =>
        ts.isForOfStatement(parent) || (ts.isBreakStatement(node) && ts.isSwitchStatement(parent)),
    );

  const runLoop = (node: ts.ForOfStatement, scope: Scope) => {
    const list = node.initializer;
    if (
      !ts.isVariableDeclarationList(list) ||
      !isModelled(list) ||
      node.awaitModifier !== undefined
    ) {
      refuse(node);
      return;
    }
    machine.split(evaluate(node.expression, scope), (item) => {
      if (item.kind !== "reference") return refuse(node.expression);
      loops.iterate(
        item.id,
        node,
        (element) => {
          const inner: Scope = { cells: new Map(), parent: scope };
          bind(list.declarations[0].name, element, inner);
          run(node.statement, inner);
        },
        node.expression,
      );
      return machine.UNDEFINED;
    });
  };

  const run = (node: ts.Statement, scope: Scope) => {
    if (ts.isReturnStatement(node)) {
      const value =
        node.expression === undefined ? machine.UNDEFINED : evaluate(node.expression, scope);
      machine.exit("return", value);
      return;
    }
    if (ts.isThrowStatement(node)) {
      machine.exit("throw", evaluate(node.expression, scope));
      return;
    }
    if (ts.isBlock(node)) {
      runBlock(node.statements, { cells: new Map(), parent: scope });
      return;
    }
    if (ts.isIfStatement(node)) {
      const enter = (statement: ts.Statement | undefined) => () => {
        if (statement !== undefined) run(statement, scope);
        return machine.UNDEFINED;
      };
      machine.branch(
        operators.getTruth(evaluate(node.expression, scope)),
        enter(node.thenStatement),
        enter(node.elseStatement),
      );
      return;
    }
    if (ts.isVariableStatement(node)) {
      if (isModelled(node.declarationList)) runVariables(node.declarationList, scope);
      else refuse(node);
      return;
    }
    if (ts.isExpressionStatement(node)) {
      evaluate(node.expression, scope);
      return;
    }
    if (ts.isForOfStatement(node)) {
      runLoop(node, scope);
      return;
    }
    if (ts.isSwitchStatement(node)) {
      runSwitch(node, scope);
      return;
    }
    if (ts.isBreakOrContinueStatement(node) && node.label === undefined) {
      machine.exit(
        ts.isBreakStatement(node) ? "break" : "continue",
        machine.UNDEFINED,
        getExitTarget(node),
      );
      return;
    }
    const isInert =
      ts.isFunctionDeclaration(node) ||
      ts.isEmptyStatement(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node);
    if (!isInert) refuse(node);
  };

  const runStatements = (statements: readonly ts.Statement[], scope: Scope) => {
    for (const statement of statements) {
      if (machine.isDead()) return;
      run(statement, scope);
    }
  };

  const declareNames = (statements: readonly ts.Statement[], scope: Scope) => {
    for (const statement of statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
        declare(
          statement.name,
          machine.toValue({ kind: "function", node: statement, scope }),
          scope,
        );
      }
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          declare(declaration.name, machine.toValue({ kind: "uninitialized" }), scope);
        }
      }
    }
  };

  const runBlock = (statements: readonly ts.Statement[], scope: Scope) => {
    declareNames(statements, scope);
    runStatements(statements, scope);
  };

  return {
    call: (node: FunctionNode, given: readonly Value[]) => callFunction(node, globals, given, node),
  };
};
