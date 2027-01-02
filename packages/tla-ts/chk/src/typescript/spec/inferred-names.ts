import ts from "@typescript/typescript6";
import { hasModifier } from "../context";
import type { ProgramFile } from "./specialize";
import { isUninstantiated } from "./strip-types";

export const getLiteralKey = (name: ts.PropertyName) => {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name))
    return name.text;
  if (ts.isNumericLiteral(name)) return String(Number(name.text));
  if (ts.isBigIntLiteral(name)) return BigInt(name.text.slice(0, -1)).toString();
  return undefined;
};

type FunctionNode =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.MethodDeclaration
  | ts.AccessorDeclaration
  | ts.ConstructorDeclaration;

export type UnitFunction = FunctionNode | ts.ArrowFunction;

interface FunctionRecord {
  key: ts.Node;
  node: UnitFunction | undefined;
  children: FunctionRecord[];
  inferredName: string;
  isEager: boolean;
  isPreparsed: boolean;
}

interface FunctionState {
  isNextLikelyCalled: boolean;
  wasPreviousLikelyCalled: boolean;
}

interface StackName {
  name: string;
  isVariable: boolean;
}

type UnitRoot =
  | { kind: "script" | "module"; sourceFile: ts.SourceFile; statements?: readonly ts.Statement[] }
  | { kind: "wrapper"; node: ts.FunctionExpression }
  | { kind: "function"; node: UnitFunction; sharedName: string };

const isAsync = (node: ts.Node) =>
  ts.canHaveModifiers(node) &&
  ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) === true;

const TYPE_WRAPPERS = new Set([
  ts.SyntaxKind.AsExpression,
  ts.SyntaxKind.SatisfiesExpression,
  ts.SyntaxKind.NonNullExpression,
  ts.SyntaxKind.TypeAssertionExpression,
  ts.SyntaxKind.ExpressionWithTypeArguments,
]);

const CHAIN_KINDS = new Set([
  ts.SyntaxKind.PropertyAccessExpression,
  ts.SyntaxKind.ElementAccessExpression,
  ts.SyntaxKind.CallExpression,
  ts.SyntaxKind.TaggedTemplateExpression,
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.NewExpression,
]);

const PRIMARY_KEYWORDS = new Set([
  ts.SyntaxKind.ThisKeyword,
  ts.SyntaxKind.SuperKeyword,
  ts.SyntaxKind.TrueKeyword,
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.NullKeyword,
]);

const isTypeWrapper = (
  node: ts.Node,
): node is
  | ts.AsExpression
  | ts.SatisfiesExpression
  | ts.NonNullExpression
  | ts.TypeAssertion
  | ts.ExpressionWithTypeArguments => TYPE_WRAPPERS.has(node.kind);

const skipTypes = (node: ts.Expression): ts.Expression => {
  let current = node;
  while (isTypeWrapper(current)) current = current.expression;
  return current;
};

const skipParentheses = (node: ts.Expression): ts.Expression => {
  let current = node;
  for (;;) {
    const inner = skipTypes(current);
    if (!ts.isParenthesizedExpression(inner)) return inner;
    current = inner.expression;
  }
};

const getFirstNode = (node: ts.Expression): ts.Expression => {
  let current = node;
  for (;;) {
    if (ts.isBinaryExpression(current)) {
      current = current.left;
      continue;
    }
    if (
      ts.isCallExpression(current) ||
      ts.isPropertyAccessExpression(current) ||
      ts.isElementAccessExpression(current) ||
      isTypeWrapper(current)
    ) {
      current = current.expression;
      continue;
    }
    if (ts.isTaggedTemplateExpression(current)) {
      current = current.tag;
      continue;
    }
    if (ts.isConditionalExpression(current)) {
      current = current.condition;
      continue;
    }
    if (ts.isPostfixUnaryExpression(current)) {
      current = current.operand;
      continue;
    }
    return current;
  }
};

const startsWithFunction = (node: ts.Expression) => {
  const first = getFirstNode(node);
  return ts.isFunctionExpression(first) && !isAsync(first);
};

const isCommaExpression = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken;

const getCommaElements = (node: ts.Expression): ts.Expression[] =>
  isCommaExpression(node) ? [...getCommaElements(node.left), node.right] : [node];

const isLogicalAssignment = (kind: ts.SyntaxKind) =>
  kind === ts.SyntaxKind.EqualsToken ||
  kind === ts.SyntaxKind.BarBarEqualsToken ||
  kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
  kind === ts.SyntaxKind.QuestionQuestionEqualsToken;

const isAssignment = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) &&
  node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
  node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

const isCallOrNew = (node: ts.Expression) => {
  const value = skipParentheses(node);
  return (
    (ts.isCallExpression(value) &&
      (value.flags & ts.NodeFlags.OptionalChain) === 0 &&
      value.expression.kind !== ts.SyntaxKind.ImportKeyword) ||
    ts.isTaggedTemplateExpression(value) ||
    ts.isNewExpression(value)
  );
};

const isArrayIndex = (text: string) => /^(0|[1-9]\d*)$/.test(text) && Number(text) < 4294967295;

// V8 marks an arrow could_be_immediately_invoked when its head directly follows a primary `(`.
const isFirstInParentheses = (node: ts.ArrowFunction) => {
  let child: ts.Node = node;
  for (;;) {
    const parent = child.parent;
    if (ts.isParenthesizedExpression(parent)) return true;
    const isFirst =
      (isCommaExpression(parent) && parent.left === child) ||
      (isTypeWrapper(parent) && parent.expression === child);
    if (!isFirst) return false;
    child = parent;
  }
};

const hasDecorators = (node: ts.Node) =>
  ts.canHaveDecorators(node) && (ts.getDecorators(node)?.length ?? 0) > 0;

const isThisParameter = (node: ts.ParameterDeclaration) =>
  ts.isIdentifier(node.name) && node.name.text === "this";

const isUppercase = (name: string) =>
  name !== "" && /^\p{Lu}$/u.test(String.fromCharCode(name.charCodeAt(0)));

const parseUnit = (root: UnitRoot) => {
  const names: StackName[] = [];
  let scopeDepth = 0;
  let functionsToInfer: FunctionRecord[] = [];
  let isLazyMode = true;
  let isScriptScope = false;
  let arrowHeadDepth = 0;
  let isUnknown = false;
  const functionStates: FunctionState[] = [
    { isNextLikelyCalled: false, wasPreviousLikelyCalled: false },
  ];
  const rootRecord: FunctionRecord = {
    key: "sourceFile" in root ? root.sourceFile : root.node,
    node: undefined,
    children: [],
    inferredName: "",
    isEager: true,
    isPreparsed: false,
  };
  let current = rootRecord;

  const openState = () => {
    scopeDepth++;
    return names.length;
  };
  const closeState = (top: number) => {
    while (names.length > top) names.pop();
    scopeDepth--;
  };
  // V8's FuncNameInferrer::PushEnclosingName pushes without checking IsOpen.
  const pushEnclosingName = (name: string) => {
    if (isUppercase(name)) names.push({ name, isVariable: false });
  };
  const pushLiteralName = (name: string) => {
    if (scopeDepth > 0 && name !== "prototype") names.push({ name, isVariable: false });
  };
  const pushVariableName = (name: string) => {
    if (scopeDepth > 0) names.push({ name, isVariable: true });
  };
  const pushPropertyName = (index: ts.Expression) => {
    const key = skipParentheses(index);
    pushLiteralName(
      (ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key)) &&
        !isArrayIndex(key.text)
        ? key.text
        : "<computed>",
    );
  };
  const addFunction = (record: FunctionRecord) => {
    if (scopeDepth > 0) functionsToInfer.push(record);
  };
  const removeLastFunction = () => {
    if (scopeDepth > 0) functionsToInfer.pop();
  };
  const removeAsyncKeywordFromEnd = () => {
    if (scopeDepth > 0) names.pop();
  };
  const makeNameFromStack = () => {
    let result = "";
    for (let index = 0; index < names.length; index++) {
      const name = names[index];
      // V8's MakeNameFromStack skips a variable name followed by another.
      if (index + 1 < names.length && name.isVariable && names[index + 1].isVariable) continue;
      if (result !== "") result += ".";
      result += name.name;
    }
    return result;
  };
  const infer = () => {
    if (functionsToInfer.length === 0) return;
    const name = makeNameFromStack();
    for (const record of functionsToInfer) record.inferredName = name;
    functionsToInfer = [];
  };

  const getFunctionState = () => functionStates[functionStates.length - 1];
  const enterFunctionState = () => {
    const outer = getFunctionState();
    outer.wasPreviousLikelyCalled = outer.isNextLikelyCalled;
    outer.isNextLikelyCalled = false;
    functionStates.push({ isNextLikelyCalled: false, wasPreviousLikelyCalled: false });
  };

  const addRecord = (
    key: ts.Node,
    node: UnitFunction | undefined,
    options: { isEager: boolean; isPreparsed: boolean },
  ) => {
    const record = {
      key,
      node,
      children: [],
      inferredName: "",
      isEager: options.isEager,
      isPreparsed: options.isPreparsed,
    };
    current.children.push(record);
    return record;
  };

  const parseFunctionLiteral = (
    node: FunctionNode,
    key: ts.Node,
    options: { isAnonymous: boolean },
  ) => {
    const isEager = getFunctionState().isNextLikelyCalled;
    const record = addRecord(key, node, { isEager, isPreparsed: isLazyMode && !isEager });
    if (!record.isPreparsed) {
      const outer = { isLazyMode, isScriptScope, current };
      isLazyMode = true;
      isScriptScope = false;
      current = record;
      enterFunctionState();
      parseFormalParameters(node.parameters);
      if (node.body !== undefined) parseStatements(node.body.statements);
      functionStates.pop();
      isLazyMode = outer.isLazyMode;
      isScriptScope = outer.isScriptScope;
      current = outer.current;
    }
    if (options.isAnonymous) addFunction(record);
    return record;
  };

  const parseArrowFunction = (node: ts.ArrowFunction) => {
    const outerRecord = current;
    const isEager = !isAsync(node) && isFirstInParentheses(node);
    const record = addRecord(node, node, { isEager, isPreparsed: false });
    current = record;
    const hasParentheses = hasArrowParentheses(node);
    if (isAsync(node)) {
      if (hasParentheses) {
        pushVariableName("async");
        arrowHeadDepth++;
        for (const parameter of node.parameters) parseCoverParameter(parameter);
        arrowHeadDepth--;
        removeAsyncKeywordFromEnd();
      }
    } else if (hasParentheses && node.parameters.length > 0) {
      arrowHeadDepth++;
      for (const parameter of node.parameters) {
        if (parameter.dotDotDotToken === undefined) parseCoverParameter(parameter);
        else parseBindingTarget(parameter.name);
      }
      arrowHeadDepth--;
    }
    record.isPreparsed =
      isLazyMode && !isEager && isScriptScope && arrowHeadDepth === 0 && ts.isBlock(node.body);
    enterFunctionState();
    if (!record.isPreparsed) parseArrowBody(node.body);
    functionStates.pop();
    current = outerRecord;
    addFunction(record);
    return record;
  };

  const parseArrowBody = (body: ts.ConciseBody) => {
    const outerScriptScope = isScriptScope;
    isScriptScope = false;
    if (ts.isBlock(body)) parseStatements(body.statements);
    else parseAssignment(body);
    isScriptScope = outerScriptScope;
  };

  const hasArrowParentheses = (node: ts.ArrowFunction) =>
    node.parameters.length !== 1 ||
    node.parameters[0].pos !==
      (ts.getModifiers(node)?.find((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)
        ?.end ?? node.pos);

  const parseCoverParameter = (parameter: ts.ParameterDeclaration) => {
    const top = openState();
    parseBindingTarget(parameter.name);
    if (parameter.initializer !== undefined) parseAssignmentValue(parameter.initializer);
    closeState(top);
  };

  const parseFormalParameters = (parameters: readonly ts.ParameterDeclaration[]) => {
    for (const parameter of parameters) {
      if (isThisParameter(parameter)) continue;
      if (
        ts.isParameterPropertyDeclaration(parameter, parameter.parent) ||
        hasDecorators(parameter)
      ) {
        isUnknown = true;
      }
      const top = openState();
      parseBindingTarget(parameter.name);
      if (parameter.initializer !== undefined) parseAssignment(parameter.initializer);
      closeState(top);
    }
  };

  const parseBindingTarget = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) pushVariableName(name.text);
    else if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        const top = openState();
        if (element.dotDotDotToken !== undefined) parseBindingElement(element.name, undefined);
        else if (element.propertyName === undefined) {
          const text = ts.isIdentifier(element.name) ? element.name.text : "";
          pushLiteralName(text);
          pushVariableName(text);
          if (element.initializer !== undefined) parseAssignment(element.initializer);
        } else {
          parsePropertyKey(element.propertyName);
          parseBindingElement(element.name, element.initializer);
        }
        infer();
        closeState(top);
      }
    } else {
      for (const element of name.elements) {
        if (ts.isBindingElement(element)) parseBindingElement(element.name, element.initializer);
      }
    }
  };

  const parseBindingElement = (name: ts.BindingName, initializer: ts.Expression | undefined) => {
    const top = openState();
    parseBindingTarget(name);
    if (initializer !== undefined) parseAssignmentValue(initializer);
    closeState(top);
  };

  const parseAssignmentValue = (value: ts.Expression) => {
    parseAssignment(value);
    if (isCallOrNew(value)) removeLastFunction();
    else infer();
  };

  const parsePropertyKey = (name: ts.PropertyName) => {
    if (ts.isComputedPropertyName(name)) parseAssignment(name.expression);
    else pushLiteralName(ts.isPrivateIdentifier(name) ? name.text : (getLiteralKey(name) ?? ""));
  };

  const parseClass = (node: ts.ClassLikeDeclaration) => {
    if (hasDecorators(node)) isUnknown = true;
    const outerScriptScope = isScriptScope;
    isScriptScope = false;
    const heritage = node.heritageClauses?.find(
      (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
    );
    if (heritage !== undefined) {
      const top = openState();
      parseExpression(heritage.types[0].expression);
      closeState(top);
    }
    let constructorRecord: FunctionRecord | undefined;
    for (const member of node.members) {
      if (hasDecorators(member) || hasModifier(member, ts.SyntaxKind.AccessorKeyword)) {
        isUnknown = true;
      }
      if (ts.isClassStaticBlockDeclaration(member)) {
        enterFunctionState();
        parseStatements(member.body.statements);
        functionStates.pop();
        continue;
      }
      if (ts.isPropertyDeclaration(member)) {
        if (
          hasModifier(member, ts.SyntaxKind.DeclareKeyword) ||
          hasModifier(member, ts.SyntaxKind.AbstractKeyword)
        ) {
          continue;
        }
      } else if (
        !(
          ts.isMethodDeclaration(member) ||
          ts.isAccessor(member) ||
          ts.isConstructorDeclaration(member)
        ) ||
        member.body === undefined
      ) {
        continue;
      }
      const top = openState();
      // V8 pushes no name for a member named `static` whose first token is that `static`.
      const isNamedStatic =
        !hasModifier(member, ts.SyntaxKind.StaticKeyword) &&
        (ts.isPropertyDeclaration(member) ||
          (ts.isMethodDeclaration(member) &&
            member.asteriskToken === undefined &&
            !isAsync(member))) &&
        ts.isIdentifier(member.name) &&
        member.name.text === "static";
      if (ts.isConstructorDeclaration(member)) pushLiteralName("constructor");
      else if (!isNamedStatic) parsePropertyKey(member.name);
      if (ts.isPropertyDeclaration(member)) {
        if (member.initializer !== undefined) {
          enterFunctionState();
          parseAssignment(member.initializer);
          functionStates.pop();
        }
      } else if (ts.isConstructorDeclaration(member)) {
        constructorRecord = parseFunctionLiteral(member, node, { isAnonymous: false });
      } else if (ts.isMethodDeclaration(member) || ts.isAccessor(member)) {
        parseFunctionLiteral(member, member, {
          isAnonymous: ts.isComputedPropertyName(member.name),
        });
      }
      infer();
      closeState(top);
    }
    isScriptScope = outerScriptScope;
    addFunction(
      constructorRecord ?? addRecord(node, undefined, { isEager: false, isPreparsed: false }),
    );
  };

  const parseObjectLiteral = (node: ts.ObjectLiteralExpression) => {
    for (const property of node.properties) {
      const top = openState();
      if (ts.isPropertyAssignment(property)) {
        parsePropertyKey(property.name);
        parseAssignment(property.initializer);
      } else if (ts.isShorthandPropertyAssignment(property)) {
        pushLiteralName(property.name.text);
        pushVariableName(property.name.text);
        if (property.objectAssignmentInitializer !== undefined) {
          parseAssignment(property.objectAssignmentInitializer);
        }
      } else if (ts.isSpreadAssignment(property)) {
        parseAssignment(property.expression);
      } else {
        parsePropertyKey(property.name);
        parseFunctionLiteral(property, property, {
          isAnonymous: ts.isComputedPropertyName(property.name),
        });
      }
      infer();
      closeState(top);
    }
  };

  const parseExpressionList = (node: ts.Expression) => {
    const elements = getCommaElements(node);
    let record: FunctionRecord | undefined;
    for (let index = 0; index < elements.length; index++) {
      const functionState = getFunctionState();
      if (
        index > 0 &&
        startsWithFunction(elements[index]) &&
        functionState.wasPreviousLikelyCalled
      ) {
        functionState.isNextLikelyCalled = true;
      }
      record = parseAssignment(elements[index]);
    }
    return elements.length === 1 ? record : undefined;
  };

  const parseAssignment = (node: ts.Expression): FunctionRecord | undefined => {
    const value = skipTypes(node);
    if (ts.isYieldExpression(value)) {
      if (value.expression !== undefined) parseAssignment(value.expression);
      return undefined;
    }
    const top = openState();
    let record: FunctionRecord | undefined;
    if (isAssignment(value)) {
      parseExpression(value.left);
      if (isLogicalAssignment(value.operatorToken.kind)) parseAssignmentValue(value.right);
      else {
        parseAssignment(value.right);
        removeLastFunction();
      }
    } else record = parseExpression(value);
    closeState(top);
    return record;
  };

  const parseConditional = (node: ts.ConditionalExpression) => {
    parseExpression(node.condition);
    let link = node;
    for (;;) {
      parseAssignment(link.whenTrue);
      const whenFalse = skipTypes(link.whenFalse);
      if (!ts.isConditionalExpression(whenFalse)) {
        parseAssignment(link.whenFalse);
        return;
      }
      const top = openState();
      parseExpression(whenFalse.condition);
      closeState(top);
      link = whenFalse;
    }
  };

  const parseArguments = (args: readonly ts.Expression[]) => {
    for (const argument of args) {
      parseAssignment(ts.isSpreadElement(argument) ? argument.expression : argument);
    }
  };

  const parseTemplate = (template: ts.TemplateLiteral) => {
    if (ts.isTemplateExpression(template)) {
      for (const span of template.templateSpans) parseExpressionList(span.expression);
    }
  };

  const parseNew = (node: ts.NewExpression) => {
    parseChain(node.expression, { isMemberOnly: true });
    if (node.arguments !== undefined) parseArguments(node.arguments);
  };

  const parseChain = (
    node: ts.Expression,
    options: { isMemberOnly: boolean },
  ): FunctionRecord | undefined => {
    const links: ts.Expression[] = [];
    let primary = node;
    for (;;) {
      if (
        ts.isPropertyAccessExpression(primary) ||
        ts.isElementAccessExpression(primary) ||
        ts.isCallExpression(primary) ||
        isTypeWrapper(primary)
      ) {
        links.push(primary);
        primary = primary.expression;
      } else if (ts.isTaggedTemplateExpression(primary)) {
        links.push(primary);
        primary = primary.tag;
      } else break;
    }
    let record: FunctionRecord | undefined;
    if (primary.kind === ts.SyntaxKind.ImportKeyword) {
      const call = links.pop();
      if (call !== undefined && ts.isCallExpression(call)) {
        for (const argument of call.arguments) parseAssignment(argument);
      }
    } else record = parsePrimary(primary);
    let isContinuation = false;
    for (let index = links.length - 1; index >= 0; index--) {
      const link = links[index];
      if (isTypeWrapper(link)) continue;
      if (
        (ts.isPropertyAccessExpression(link) ||
          ts.isElementAccessExpression(link) ||
          ts.isCallExpression(link)) &&
        link.questionDotToken !== undefined
      ) {
        isContinuation = true;
      }
      if (ts.isPropertyAccessExpression(link)) pushLiteralName(link.name.text);
      else if (ts.isElementAccessExpression(link)) {
        parseExpressionList(link.argumentExpression);
        if (!isContinuation) pushPropertyName(link.argumentExpression);
      } else if (ts.isCallExpression(link)) {
        if (options.isMemberOnly) isUnknown = true;
        // V8's SetShouldEagerCompile keeps a preparsed function lazy.
        if (record !== undefined && !record.isPreparsed) record.isEager = true;
        const isAsyncHead =
          !isContinuation &&
          index === links.length - 1 &&
          ts.isIdentifier(primary) &&
          primary.text === "async" &&
          primary.end - primary.getStart() === "async".length &&
          !/[\n\r\u2028\u2029]/.test(
            primary.getSourceFile().text.slice(primary.end, link.arguments.pos),
          );
        isContinuation = true;
        if (isAsyncHead) arrowHeadDepth++;
        parseArguments(link.arguments);
        if (isAsyncHead) arrowHeadDepth--;
        removeLastFunction();
      } else if (ts.isTaggedTemplateExpression(link)) {
        if (!isContinuation && record !== undefined && !record.isPreparsed) record.isEager = true;
        parseTemplate(link.template);
      }
      record = undefined;
    }
    return record;
  };

  const parsePrimary = (node: ts.Expression): FunctionRecord | undefined => {
    if (ts.isParenthesizedExpression(node)) {
      if (ts.isFunctionExpression(getFirstNode(node.expression))) {
        getFunctionState().isNextLikelyCalled = true;
      }
      arrowHeadDepth++;
      const record = parseExpressionList(node.expression);
      arrowHeadDepth--;
      return record;
    }
    if (ts.isNewExpression(node)) {
      parseNew(node);
      return undefined;
    }
    return parseExpression(node);
  };

  const parseExpression = (node: ts.Expression): FunctionRecord | undefined => {
    if (CHAIN_KINDS.has(node.kind)) return parseChain(node, { isMemberOnly: false });
    if (isTypeWrapper(node)) return parseExpression(node.expression);
    if (ts.isIdentifier(node)) pushVariableName(node.text);
    else if (ts.isFunctionExpression(node))
      return parseFunctionLiteral(node, node, { isAnonymous: node.name === undefined });
    else if (ts.isArrowFunction(node)) return parseArrowFunction(node);
    else if (ts.isClassExpression(node)) parseClass(node);
    else if (ts.isObjectLiteralExpression(node)) parseObjectLiteral(node);
    else if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) {
        if (ts.isSpreadElement(element)) parseAssignment(element.expression);
        else if (!ts.isOmittedExpression(element)) parseAssignment(element);
      }
    } else if (ts.isTemplateExpression(node)) parseTemplate(node);
    else if (ts.isConditionalExpression(node)) parseConditional(node);
    else if (ts.isBinaryExpression(node)) {
      if (isAssignment(node) || isCommaExpression(node)) isUnknown = true;
      if (ts.isPrivateIdentifier(node.left)) pushLiteralName(node.left.text);
      else parseExpression(node.left);
      parseExpression(node.right);
    } else if (ts.isPrefixUnaryExpression(node)) {
      // V8's ParseUnaryOrPrefixExpression assumes `!function` is called.
      if (node.operator === ts.SyntaxKind.ExclamationToken && startsWithFunction(node.operand)) {
        getFunctionState().isNextLikelyCalled = true;
      }
      parseExpression(node.operand);
    } else if (ts.isPostfixUnaryExpression(node)) parseExpression(node.operand);
    else if (
      ts.isAwaitExpression(node) ||
      ts.isTypeOfExpression(node) ||
      ts.isVoidExpression(node) ||
      ts.isDeleteExpression(node)
    ) {
      parseExpression(node.expression);
    } else if (ts.isYieldExpression(node)) parseAssignment(node);
    else if (
      !ts.isLiteralExpression(node) &&
      !ts.isMetaProperty(node) &&
      !PRIMARY_KEYWORDS.has(node.kind)
    ) {
      isUnknown = true;
    }
    return undefined;
  };

  const parseVariableDeclarations = (
    list: ts.VariableDeclarationList,
    options: { isForEach: boolean },
  ) => {
    const isLet = (list.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Let;
    for (const declaration of list.declarations) {
      const top = openState();
      if (ts.isIdentifier(declaration.name)) {
        if (declaration.initializer !== undefined || options.isForEach || isLet) {
          pushVariableName(declaration.name.text);
        }
      } else parseBindingTarget(declaration.name);
      if (declaration.initializer !== undefined) {
        if (ts.isIdentifier(declaration.name)) parseAssignmentValue(declaration.initializer);
        else parseAssignment(declaration.initializer);
      }
      closeState(top);
    }
  };

  const isLexical = (list: ts.VariableDeclarationList) =>
    (list.flags & ts.NodeFlags.BlockScoped) !== 0;

  const parseInnerScope = (parse: () => void) => {
    const outerScriptScope = isScriptScope;
    isScriptScope = false;
    parse();
    isScriptScope = outerScriptScope;
  };

  const parseStatements = (statements: readonly ts.Statement[]) => {
    for (const statement of statements) parseStatement(statement);
  };

  const parseStatement = (node: ts.Statement): void => {
    if (hasModifier(node, ts.SyntaxKind.DeclareKeyword)) return;
    if (ts.isExpressionStatement(node)) parseExpressionList(node.expression);
    else if (ts.isVariableStatement(node))
      parseVariableDeclarations(node.declarationList, { isForEach: false });
    else if (ts.isFunctionDeclaration(node)) {
      if (node.body === undefined) return;
      const top = openState();
      pushEnclosingName(node.name?.text ?? "default");
      parseFunctionLiteral(node, node, { isAnonymous: false });
      closeState(top);
    } else if (ts.isClassDeclaration(node)) parseClass(node);
    else if (ts.isBlock(node)) parseInnerScope(() => parseStatements(node.statements));
    else if (ts.isIfStatement(node)) {
      parseExpressionList(node.expression);
      parseStatement(node.thenStatement);
      if (node.elseStatement !== undefined) parseStatement(node.elseStatement);
    } else if (ts.isDoStatement(node)) {
      parseStatement(node.statement);
      parseExpressionList(node.expression);
    } else if (ts.isWhileStatement(node)) {
      parseExpressionList(node.expression);
      parseStatement(node.statement);
    } else if (ts.isForStatement(node)) parseForStatement(node);
    else if (ts.isForInStatement(node) || ts.isForOfStatement(node)) parseForEachStatement(node);
    else if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) {
      if (node.expression !== undefined) parseExpressionList(node.expression);
    } else if (ts.isSwitchStatement(node)) {
      parseExpressionList(node.expression);
      parseInnerScope(() => {
        for (const clause of node.caseBlock.clauses) {
          if (ts.isCaseClause(clause)) parseExpressionList(clause.expression);
          parseStatements(clause.statements);
        }
      });
    } else if (ts.isTryStatement(node)) {
      parseStatement(node.tryBlock);
      if (node.catchClause !== undefined) {
        const catchClause = node.catchClause;
        parseInnerScope(() => {
          const name = catchClause.variableDeclaration?.name;
          if (name !== undefined && !ts.isIdentifier(name)) parseBindingTarget(name);
          parseStatement(catchClause.block);
        });
      }
      if (node.finallyBlock !== undefined) parseStatement(node.finallyBlock);
    } else if (ts.isLabeledStatement(node)) parseStatement(node.statement);
    else if (ts.isWithStatement(node)) {
      parseExpressionList(node.expression);
      parseStatement(node.statement);
    } else if (ts.isExportAssignment(node)) {
      if (node.isExportEquals === true) isUnknown = true;
      else parseAssignment(node.expression);
    } else if (
      ts.isEnumDeclaration(node) ||
      (ts.isModuleDeclaration(node) && !isUninstantiated(node)) ||
      (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly)
    ) {
      isUnknown = true;
    } else if (
      !ts.isEmptyStatement(node) &&
      !ts.isDebuggerStatement(node) &&
      !ts.isBreakOrContinueStatement(node) &&
      !ts.isImportDeclaration(node) &&
      !ts.isImportEqualsDeclaration(node) &&
      !ts.isModuleDeclaration(node) &&
      !ts.isExportDeclaration(node) &&
      !ts.isTypeAliasDeclaration(node) &&
      !ts.isInterfaceDeclaration(node)
    ) {
      isUnknown = true;
    }
  };

  const parseForStatement = (node: ts.ForStatement) => {
    const parse = () => {
      const initializer = node.initializer;
      if (initializer !== undefined) {
        if (ts.isVariableDeclarationList(initializer))
          parseVariableDeclarations(initializer, { isForEach: false });
        else parseExpressionList(initializer);
      }
      if (node.condition !== undefined) parseExpressionList(node.condition);
      if (node.incrementor !== undefined) parseExpressionList(node.incrementor);
      parseStatement(node.statement);
    };
    if (
      node.initializer !== undefined &&
      ts.isVariableDeclarationList(node.initializer) &&
      isLexical(node.initializer)
    ) {
      parseInnerScope(parse);
    } else parse();
  };

  const parseForEachStatement = (node: ts.ForInStatement | ts.ForOfStatement) => {
    const initializer = node.initializer;
    const isAwait = ts.isForOfStatement(node) && node.awaitModifier !== undefined;
    const isLexicalLoop =
      isAwait || (ts.isVariableDeclarationList(initializer) && isLexical(initializer));
    const parse = () => {
      const parseEnumerable = () => {
        if (ts.isForOfStatement(node)) parseAssignment(node.expression);
        else parseExpressionList(node.expression);
      };
      if (ts.isVariableDeclarationList(initializer)) {
        parseVariableDeclarations(initializer, { isForEach: true });
        parseInnerScope(parseEnumerable);
      } else {
        if (isAwait) parseExpression(initializer);
        else parseExpressionList(initializer);
        parseEnumerable();
      }
      parseStatement(node.statement);
    };
    if (isLexicalLoop) parseInnerScope(parse);
    else parse();
  };

  if (root.kind === "function") {
    const node = root.node;
    pushEnclosingName(root.sharedName);
    if (ts.isArrowFunction(node)) {
      isLazyMode = false;
      parseFormalParameters(node.parameters);
      enterFunctionState();
      parseArrowBody(node.body);
    } else {
      enterFunctionState();
      parseFormalParameters(node.parameters);
      if (node.body !== undefined) parseStatements(node.body.statements);
    }
  } else if (root.kind === "wrapper") parseStatements(root.node.body.statements);
  else {
    isScriptScope = root.kind === "script";
    parseStatements(root.statements ?? root.sourceFile.statements);
  }
  return { rootRecord, isUnknown };
};

const getWrapper = (sourceFile: ts.SourceFile) => {
  const statement = sourceFile.statements[0];
  const wrapper =
    ts.isExpressionStatement(statement) && ts.isParenthesizedExpression(statement.expression)
      ? statement.expression.expression
      : undefined;
  return wrapper !== undefined && ts.isFunctionExpression(wrapper) ? wrapper : undefined;
};

// V8 infers a function's name in the parse that makes its SharedFunctionInfo: its nearest lazy parent's.
export const getInferredNames = (
  files: readonly ProgramFile[],
  getSharedName: (node: UnitFunction) => string,
) => {
  const inferredNames = new Map<ts.Node, string>();
  for (const file of files) {
    if (file.kind === "json" || file.isRejected === true) continue;
    if (file.ensureSourceFile !== undefined) {
      file.sourceFile = file.ensureSourceFile();
      file.ensureSourceFile = undefined;
    }
    const wrapper = file.kind === "commonjs" ? getWrapper(file.sourceFile) : undefined;
    const units: UnitRoot[] = [
      wrapper !== undefined
        ? { kind: "wrapper", node: wrapper }
        : {
            kind: file.kind === "script" ? "script" : "module",
            sourceFile: file.sourceFile,
            statements: file.prunedStatements,
          },
    ];
    const fileNames = new Map<ts.Node, string>();
    let isUnknown = false;
    const create = (record: FunctionRecord) => {
      // V8 keeps an inferred name only in UncompiledData, which a function it compiles eagerly never gets.
      fileNames.set(record.key, record.isEager ? "" : record.inferredName);
      if (record.isEager) {
        for (const child of record.children) create(child);
      } else if (record.node !== undefined && (record.isPreparsed || record.children.length > 0)) {
        units.push({
          kind: "function",
          node: record.node,
          sharedName: getSharedName(record.node),
        });
      }
    };
    for (let index = 0; index < units.length && !isUnknown; index++) {
      const result = parseUnit(units[index]);
      isUnknown = result.isUnknown;
      for (const child of result.rootRecord.children) create(child);
    }
    if (!isUnknown) {
      for (const [node, name] of fileNames) inferredNames.set(node, name);
    }
  }
  return inferredNames;
};
