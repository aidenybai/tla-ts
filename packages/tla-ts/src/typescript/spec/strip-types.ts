import ts from "@typescript/typescript6";
import { TlaStrippingError, TlaTypeScriptError } from "../../errors";

interface Token {
  kind: ts.SyntaxKind;
  start: number;
  end: number;
  isAfterLineBreak: boolean;
}

const SyntaxKind = ts.SyntaxKind;

const isKept = (unit: number) =>
  (unit >= 0x09 && unit <= 0x0d) ||
  unit === 0x20 ||
  unit === 0xa0 ||
  unit === 0x1680 ||
  (unit >= 0x2000 && unit <= 0x200a) ||
  unit === 0x2028 ||
  unit === 0x2029 ||
  unit === 0x202f ||
  unit === 0x205f ||
  unit === 0x3000 ||
  unit === 0xfeff;

const NEW_LINE = /[\n\r\u2028\u2029]/;

const SPACE_UNIT = 0x20;
const BOM_UNIT = 0xfeff;

// Node's swc writes white space of the same UTF-8 length as the character that it replaces.
const getBlank = (point: number) => (point < 0x80 ? SPACE_UNIT : point < 0x800 ? 0xa0 : 0x2002);

const UNITS_CHUNK = 16_384;

const getUnitsText = (units: Uint16Array, start: number, end: number) => {
  const parts: string[] = [];
  for (let position = start; position < end; position += UNITS_CHUNK) {
    parts.push(
      Reflect.apply(
        String.fromCharCode,
        undefined,
        units.subarray(position, Math.min(position + UNITS_CHUNK, end)),
      ),
    );
  }
  return parts.join("");
};

const getUtf8Length = (point: number) =>
  point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;

const PRECEDENCES = new Map([
  [SyntaxKind.AsteriskAsteriskToken, 15],
  [SyntaxKind.AsteriskToken, 14],
  [SyntaxKind.SlashToken, 14],
  [SyntaxKind.PercentToken, 14],
  [SyntaxKind.PlusToken, 13],
  [SyntaxKind.MinusToken, 13],
  [SyntaxKind.LessThanLessThanToken, 12],
  [SyntaxKind.GreaterThanGreaterThanToken, 12],
  [SyntaxKind.GreaterThanGreaterThanGreaterThanToken, 12],
  [SyntaxKind.LessThanToken, 11],
  [SyntaxKind.LessThanEqualsToken, 11],
  [SyntaxKind.GreaterThanToken, 11],
  [SyntaxKind.GreaterThanEqualsToken, 11],
  [SyntaxKind.InKeyword, 11],
  [SyntaxKind.InstanceOfKeyword, 11],
  [SyntaxKind.EqualsEqualsToken, 10],
  [SyntaxKind.ExclamationEqualsToken, 10],
  [SyntaxKind.EqualsEqualsEqualsToken, 10],
  [SyntaxKind.ExclamationEqualsEqualsToken, 10],
  [SyntaxKind.AmpersandToken, 9],
  [SyntaxKind.CaretToken, 8],
  [SyntaxKind.BarToken, 7],
  [SyntaxKind.AmpersandAmpersandToken, 6],
  [SyntaxKind.BarBarToken, 5],
  [SyntaxKind.QuestionQuestionToken, 4],
]);

const ASI_HAZARDS = new Set([
  SyntaxKind.OpenParenToken,
  SyntaxKind.OpenBracketToken,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.PlusToken,
  SyntaxKind.MinusToken,
  SyntaxKind.SlashToken,
  SyntaxKind.SlashEqualsToken,
]);

const EXPRESSION_HAZARDS = new Set([
  SyntaxKind.OpenParenToken,
  SyntaxKind.OpenBracketToken,
  SyntaxKind.NoSubstitutionTemplateLiteral,
]);

const MODIFIER_FOLLOWERS = new Set([
  SyntaxKind.OpenBracketToken,
  SyntaxKind.OpenBraceToken,
  SyntaxKind.AsteriskToken,
  SyntaxKind.DotDotDotToken,
  SyntaxKind.PrivateIdentifier,
  SyntaxKind.StringLiteral,
  SyntaxKind.NumericLiteral,
  SyntaxKind.BigIntLiteral,
]);

const STRIPPED_MODIFIERS = new Set([
  SyntaxKind.ReadonlyKeyword,
  SyntaxKind.PublicKeyword,
  SyntaxKind.ProtectedKeyword,
  SyntaxKind.PrivateKeyword,
  SyntaxKind.OverrideKeyword,
]);

const VISITED_KINDS = new Set([
  SyntaxKind.VariableDeclaration,
  SyntaxKind.Parameter,
  SyntaxKind.ArrowFunction,
  SyntaxKind.ReturnStatement,
  SyntaxKind.ThrowStatement,
  SyntaxKind.YieldExpression,
  SyntaxKind.ClassDeclaration,
  SyntaxKind.ClassExpression,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.FunctionExpression,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.GetAccessor,
  SyntaxKind.SetAccessor,
  SyntaxKind.InterfaceDeclaration,
  SyntaxKind.TypeAliasDeclaration,
  SyntaxKind.VariableStatement,
  SyntaxKind.EnumDeclaration,
  SyntaxKind.ModuleDeclaration,
  SyntaxKind.ImportDeclaration,
  SyntaxKind.ExportDeclaration,
  SyntaxKind.ExportAssignment,
  SyntaxKind.ImportEqualsDeclaration,
  SyntaxKind.AsExpression,
  SyntaxKind.SatisfiesExpression,
  SyntaxKind.NonNullExpression,
  SyntaxKind.TypeAssertionExpression,
  SyntaxKind.ExpressionWithTypeArguments,
  SyntaxKind.CallExpression,
  SyntaxKind.NewExpression,
  SyntaxKind.TaggedTemplateExpression,
  SyntaxKind.IfStatement,
  SyntaxKind.WithStatement,
  SyntaxKind.ForStatement,
  SyntaxKind.ForInStatement,
  SyntaxKind.ForOfStatement,
  SyntaxKind.WhileStatement,
  SyntaxKind.DoStatement,
  SyntaxKind.CatchClause,
]);

const isWord = (kind: ts.SyntaxKind) =>
  kind === SyntaxKind.Identifier ||
  (kind >= SyntaxKind.FirstKeyword && kind <= SyntaxKind.LastKeyword);

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false);

const getModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node)
    ? ts.getModifiers(node)?.find((modifier) => modifier.kind === kind)
    : undefined;

const isDeclare = (node: ts.Node): boolean => {
  if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return true;
  if (ts.isModuleDeclaration(node)) {
    return hasModifier(node, SyntaxKind.DeclareKeyword) || ts.isStringLiteral(node.name);
  }
  if (ts.isEnumDeclaration(node) || ts.isVariableStatement(node) || ts.isClassDeclaration(node)) {
    return hasModifier(node, SyntaxKind.DeclareKeyword);
  }
  if (ts.isFunctionDeclaration(node)) {
    return hasModifier(node, SyntaxKind.DeclareKeyword) || node.body === undefined;
  }
  return false;
};

const isUninstantiated = (node: ts.Node): boolean => {
  if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return true;
  if (!ts.isModuleDeclaration(node) || node.body === undefined) return false;
  return ts.isModuleBlock(node.body)
    ? node.body.statements.every(isUninstantiated)
    : isUninstantiated(node.body);
};

const UNSUPPORTED = "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX";
const INVALID = "ERR_INVALID_TYPESCRIPT_SYNTAX";
const PARAMETER_MODIFIER_WORD = /\b(?:public|private|protected|readonly|override)\b/;
const PARAMETER_MODIFIER_WORDS = new RegExp(PARAMETER_MODIFIER_WORD.source, "g");

const hasStartWithin = (starts: readonly number[], start: number, end: number) => {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (starts[middle] < start) low = middle + 1;
    else high = middle;
  }
  return low < starts.length && starts[low] < end;
};

const getInvalidParameter = (node: ts.ParameterDeclaration) => {
  const isConstructor = ts.isConstructorDeclaration(node.parent);
  if (node.dotDotDotToken !== undefined) {
    if (!isConstructor) {
      throw new TlaTypeScriptError(
        "tla-ts can't report a rest parameter property outside a constructor",
        node,
      );
    }
    return new TlaStrippingError(
      INVALID,
      "Unexpected token `...`. Expected yield, an identifier, [ or {",
      node,
      node.dotDotDotToken.getStart(),
      node.dotDotDotToken.end,
    );
  }
  if (isConstructor && !ts.isIdentifier(node.name) && node.initializer === undefined) {
    return new TlaStrippingError(
      INVALID,
      "Typescript parameter property must be an identifier or assignment pattern",
      node,
      node.name.getStart(),
      node.end,
    );
  }
  if (isConstructor && node.parent.body !== undefined) return undefined;
  return new TlaStrippingError(
    INVALID,
    "A parameter property is only allowed in a constructor implementation",
    node,
    node.getStart(),
    node.end,
  );
};

const getInvalidBody = (body: ts.Statement | undefined) =>
  body !== undefined &&
  (ts.isFunctionDeclaration(body) || ts.isClassDeclaration(body)) &&
  body.modifiers === undefined
    ? new TlaStrippingError(
        INVALID,
        "Declaration is not allowed",
        body,
        body.getStart(),
        body.getStart() + (ts.isFunctionDeclaration(body) ? "function" : "class").length,
      )
    : undefined;

const hasParameterModifier = (node: ts.ParameterDeclaration) => {
  const modifiers = node.modifiers;
  if (modifiers === undefined) return false;
  for (let index = 0; index < modifiers.length; index++) {
    if (modifiers[index].kind !== SyntaxKind.Decorator) return true;
  }
  return false;
};

const getParseError = (node: ts.Node) => {
  switch (node.kind) {
    case SyntaxKind.Parameter:
      return ts.isParameter(node) && hasParameterModifier(node)
        ? getInvalidParameter(node)
        : undefined;
    case SyntaxKind.WithStatement:
      return new TlaStrippingError(
        INVALID,
        "The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
        node,
        node.getStart(),
        node.getStart() + "with".length,
      );
    case SyntaxKind.IfStatement:
      return ts.isIfStatement(node)
        ? (getInvalidBody(node.thenStatement) ?? getInvalidBody(node.elseStatement))
        : undefined;
    case SyntaxKind.ForStatement:
    case SyntaxKind.ForInStatement:
    case SyntaxKind.ForOfStatement:
    case SyntaxKind.WhileStatement:
    case SyntaxKind.DoStatement:
      return ts.isIterationStatement(node, false) ? getInvalidBody(node.statement) : undefined;
    default:
      return undefined;
  }
};

const CONDITIONAL_ARROW = "an arrow with a return type in a conditional expression";

const hasConditionalAncestor = (node: ts.Node) => {
  for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
    if (ts.isConditionalExpression(parent)) return true;
  }
  return false;
};

// Node's parser drops parse errors in the code it parses speculatively (swc typescript.rs:826, mod.rs:462 at amaro v1.1.11).
const getSpeculativeRegion = (node: ts.Node) => {
  for (let child = node, parent = node.parent; parent !== undefined; parent = parent.parent) {
    if (ts.isArrowFunction(parent) && parent.typeParameters !== undefined) return "a generic arrow";
    if (ts.isArrowFunction(parent) && parent.type !== undefined && child === parent.type)
      return "an arrow's return type";
    if (
      ts.isArrowFunction(parent) &&
      parent.type !== undefined &&
      child === parent.body &&
      hasConditionalAncestor(parent)
    )
      return CONDITIONAL_ARROW;
    if (
      (ts.isCallExpression(parent) ||
        ts.isNewExpression(parent) ||
        ts.isTaggedTemplateExpression(parent) ||
        ts.isExpressionWithTypeArguments(parent)) &&
      parent.typeArguments?.some((argument) => argument === child)
    )
      return "type arguments";
    if (ts.isInferTypeNode(parent)) return "an infer type";
    if (
      (ts.isInterfaceDeclaration(parent) ||
        ts.isTypeAliasDeclaration(parent) ||
        ts.isEnumDeclaration(parent) ||
        ts.isModuleDeclaration(parent) ||
        (ts.isClassDeclaration(parent) && hasModifier(parent, SyntaxKind.AbstractKeyword))) &&
      hasModifier(parent, SyntaxKind.ExportKeyword) &&
      !hasModifier(parent, SyntaxKind.DeclareKeyword) &&
      !hasModifier(parent, SyntaxKind.DefaultKeyword)
    )
      return "an exported TypeScript declaration";
    child = parent;
  }
  return undefined;
};

const getSyntaxName = (node: ts.Node) =>
  ts.isParameter(node)
    ? "a parameter property"
    : ts.isWithStatement(node)
      ? "a `with` statement"
      : "a declaration as a statement body";

const findParseError = (node: ts.Node): TlaStrippingError | undefined => {
  const error = getParseError(node);
  if (error !== undefined) {
    const region = getSpeculativeRegion(node);
    if (region === undefined) return error;
    if (region === CONDITIONAL_ARROW) {
      throw new TlaTypeScriptError(
        `tla-ts can't tell how Node treats ${getSyntaxName(node)} inside ${region}`,
        node,
      );
    }
  }
  return ts.forEachChild(node, findParseError);
};

export const hasNonErasableSyntax = (node: ts.Node): boolean =>
  !isDeclare(node) &&
  (ts.isEnumDeclaration(node) ||
    (ts.isModuleDeclaration(node) && !isUninstantiated(node)) ||
    (ts.isParameter(node) &&
      ts.isConstructorDeclaration(node.parent) &&
      node.parent.body !== undefined &&
      (ts.getModifiers(node)?.length ?? 0) > 0) ||
    (ts.forEachChild(node, hasNonErasableSyntax) ?? false));

export const stripTypes = (sourceFile: ts.SourceFile): string => {
  const text = sourceFile.text;
  const replacements: [number, number][] = [];
  const overwrites = new Map<number, string>();
  const scanner = ts.createScanner(ts.ScriptTarget.ESNext, true, ts.LanguageVariant.Standard, text);

  // Node's SyntaxError at syntax it rejects, which points at the span from start to end.
  // Node's parser rejects invalid syntax anywhere in the file before its stripping rejects anything.
  const createStrippingError = (
    code: string,
    message: string,
    node: ts.Node,
    start = node.getStart(sourceFile),
    end = node.end,
  ) => findParseError(sourceFile) ?? new TlaStrippingError(code, message, node, start, end);

  let speculative: ts.Node | undefined;
  const checkParseError = (node: ts.Node, isErased: boolean) => {
    const error = getParseError(node);
    if (error === undefined) return;
    const region = getSpeculativeRegion(node);
    if (region === undefined) throw findParseError(sourceFile) ?? error;
    if (!isErased || region === CONDITIONAL_ARROW) speculative ??= node;
  };
  const checkErased = (
    node: ts.Node,
    modifierStarts: readonly number[],
    start: number,
    end: number,
  ): boolean => {
    if (node.pos >= end) return true;
    if (node.end <= start || !hasStartWithin(modifierStarts, Math.max(node.pos, start), node.end)) {
      return false;
    }
    checkParseError(node, true);
    ts.forEachChild(node, (child) => checkErased(child, modifierStarts, start, end));
    return false;
  };

  const rejectGetterParameters = (node: ts.FunctionLikeDeclaration) => {
    const extra = ts.isGetAccessor(node)
      ? node.parameters.find(
          (parameter) => !ts.isIdentifier(parameter.name) || parameter.name.text !== "this",
        )
      : undefined;
    if (extra !== undefined)
      throw new TlaTypeScriptError("A `get` accessor cannot have parameters", extra);
  };

  const getNextToken = (position: number): Token | undefined => {
    scanner.resetTokenState(position);
    const kind = scanner.scan();
    if (kind === SyntaxKind.EndOfFileToken) return undefined;
    const isGreater = kind === SyntaxKind.GreaterThanToken;
    const rescanned = isGreater ? scanner.reScanGreaterToken() : kind;
    return {
      kind: rescanned,
      start: scanner.getTokenStart(),
      end: scanner.getTokenEnd(),
      isAfterLineBreak: scanner.hasPrecedingLineBreak(),
    };
  };

  const getChildToken = (node: ts.Node, kind: ts.SyntaxKind, after = node.getStart()) => {
    const found = node
      .getChildren(sourceFile)
      .find((child) => child.kind === kind && child.getStart(sourceFile) >= after);
    if (found === undefined)
      throw new TlaTypeScriptError(`tla-ts can't find a ${SyntaxKind[kind]}`, node);
    return found;
  };

  const getPreviousToken = (node: ts.Node): ts.Node | undefined => {
    if (ts.isSourceFile(node)) return undefined;
    const siblings = node.parent
      .getChildren(sourceFile)
      .flatMap((child) =>
        child.kind === SyntaxKind.SyntaxList ? child.getChildren(sourceFile) : [child],
      )
      .filter((child) => child.kind !== SyntaxKind.JSDoc && child.end > child.pos);
    const index = siblings.indexOf(node);
    if (index <= 0) return getPreviousToken(node.parent);
    const previous = siblings[index - 1];
    return previous.getChildCount(sourceFile) === 0 ? previous : previous.getLastToken(sourceFile);
  };

  const replace = (start: number, end: number) => {
    const paren = text.indexOf("(", start);
    if (paren !== -1 && paren < end && PARAMETER_MODIFIER_WORD.test(text.slice(start, end))) {
      const modifierStarts = Array.from(
        text.slice(start, end).matchAll(PARAMETER_MODIFIER_WORDS),
        (match) => start + match.index,
      );
      const statements = sourceFile.statements;
      let low = 0;
      let high = statements.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (statements[middle].end <= start) low = middle + 1;
        else high = middle;
      }
      for (let index = low; index < statements.length && statements[index].pos < end; index++) {
        checkErased(statements[index], modifierStarts, start, end);
      }
    }
    replacements.push([start, end]);
  };
  const replaceNode = (node: ts.Node) => replace(node.getStart(sourceFile), node.end);

  const fixAsi = (node: ts.Node) => {
    const next = getNextToken(node.end);
    if (next === undefined || !next.isAfterLineBreak || !ASI_HAZARDS.has(next.kind)) return;
    const previous = getPreviousToken(node);
    if (previous === undefined) return;
    if (previous.kind === SyntaxKind.SemicolonToken) {
      overwrites.set(previous.getStart(sourceFile), ";");
      return;
    }
    overwrites.set(node.getStart(sourceFile), ";");
  };

  const fixAsiInExpression = (start: number, end: number) => {
    const next = getNextToken(end);
    if (next !== undefined && next.isAfterLineBreak && EXPRESSION_HAZARDS.has(next.kind)) {
      overwrites.set(start, ";");
    }
  };

  const stripModifiers = (start: number, keyStart: number) => {
    let position = start;
    let token = getNextToken(position);
    while (token !== undefined && position < keyStart) {
      position = token.end;
      const next = getNextToken(token.end);
      if (next === undefined || next.isAfterLineBreak) return;
      if (!isWord(next.kind) && !MODIFIER_FOLLOWERS.has(next.kind)) return;
      if (token.kind !== SyntaxKind.StaticKeyword) {
        if (!STRIPPED_MODIFIERS.has(token.kind)) return;
        replace(token.start, token.end);
      }
      token = next;
    }
  };

  const replaceToken = (token: ts.Node | undefined) => {
    if (token !== undefined) replaceNode(token);
  };

  const getMemberStart = (node: ts.Node) => {
    const decorators = ts.canHaveDecorators(node) ? ts.getDecorators(node) : undefined;
    return decorators === undefined || decorators.length === 0
      ? node.getStart(sourceFile)
      : decorators[decorators.length - 1].end;
  };

  const hasDecorators = (node: ts.Node) =>
    ts.canHaveDecorators(node) && (ts.getDecorators(node)?.length ?? 0) > 0;

  const replaceAnnotation = (node: ts.Node, type: ts.TypeNode | undefined) => {
    if (type === undefined) return;
    const colon = getChildToken(node, SyntaxKind.ColonToken);
    replace(colon.getStart(sourceFile), type.end);
  };

  const replaceAngles = (node: ts.Node, list: ts.NodeArray<ts.Node> | undefined) => {
    if (list === undefined) return;
    const less = getNextLess(node, list);
    const greater = getChildToken(node, SyntaxKind.GreaterThanToken, list.end);
    replace(less, greater.end);
  };

  const getNextLess = (node: ts.Node, list: ts.NodeArray<ts.Node>) => {
    const less = node
      .getChildren(sourceFile)
      .filter((child) => child.kind === SyntaxKind.LessThanToken && child.end <= list.pos + 1)
      .at(-1);
    if (less === undefined) throw new TlaTypeScriptError("tla-ts can't find a <", node);
    return less.getStart(sourceFile);
  };

  const fixArrowAsi = (node: ts.Expression | undefined) => {
    if (node === undefined || !ts.isArrowFunction(node) || node.typeParameters === undefined) {
      return;
    }
    if (hasModifier(node, SyntaxKind.AsyncKeyword)) return;
    const less = getNextLess(node, node.typeParameters);
    const paren = getChildToken(node, SyntaxKind.OpenParenToken).getStart(sourceFile);
    if (!NEW_LINE.test(text.slice(less, paren))) return;
    overwrites.set(paren, " ");
    overwrites.set(less, "(");
  };

  const getBaseOperator = (node: ts.Expression): ts.SyntaxKind | undefined =>
    ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
      ? getBaseOperator(node.expression)
      : ts.isBinaryExpression(node) && PRECEDENCES.has(node.operatorToken.kind)
        ? node.operatorToken.kind
        : undefined;

  const isRegrouping = (node: ts.AsExpression | ts.SatisfiesExpression) => {
    const next = getNextToken(node.end);
    const nextPrecedence = next === undefined ? undefined : PRECEDENCES.get(next.kind);
    const base = getBaseOperator(node.expression);
    if (nextPrecedence === undefined || base === undefined || next === undefined) return false;
    const basePrecedence = PRECEDENCES.get(base) ?? 0;
    if (nextPrecedence !== basePrecedence) return nextPrecedence > basePrecedence;
    return (
      base === SyntaxKind.AsteriskAsteriskToken || next.kind === SyntaxKind.AsteriskAsteriskToken
    );
  };

  const visitParameters = (parameters: ts.NodeArray<ts.ParameterDeclaration>) => {
    const first = parameters.at(0);
    if (first !== undefined && ts.isIdentifier(first.name) && first.name.text === "this") {
      const next = getNextToken(first.end);
      replace(
        first.getStart(sourceFile),
        next?.kind === SyntaxKind.CommaToken ? next.end : first.end,
      );
      for (const item of parameters.slice(1)) visit(item);
      return;
    }
    for (const item of parameters) visit(item);
  };

  const visitFunction = (node: ts.SignatureDeclarationBase & { body?: ts.Node }) => {
    replaceAngles(node, node.typeParameters);
    visitParameters(node.parameters);
    replaceAnnotation(node, node.type);
    if (node.body !== undefined) visit(node.body);
  };

  const visitClassMember = (node: ts.ClassElement) => {
    const isPrivate = node.name !== undefined && ts.isPrivateIdentifier(node.name);
    const isStatic = hasModifier(node, SyntaxKind.StaticKeyword);
    const keyStart = node.name?.getStart(sourceFile) ?? node.getStart(sourceFile);
    const accessibility =
      hasModifier(node, SyntaxKind.PublicKeyword) ||
      hasModifier(node, SyntaxKind.PrivateKeyword) ||
      hasModifier(node, SyntaxKind.ProtectedKeyword);
    const isOverride = hasModifier(node, SyntaxKind.OverrideKeyword);
    const isAbstract = hasModifier(node, SyntaxKind.AbstractKeyword);
    const start = getMemberStart(node);
    const isHazardKey =
      node.name !== undefined &&
      (ts.isComputedPropertyName(node.name) ||
        (ts.isIdentifier(node.name) && ["in", "instanceof"].includes(node.name.text)));
    if (ts.isIndexSignatureDeclaration(node)) {
      replaceNode(node);
      return;
    }
    if (ts.isConstructorDeclaration(node)) {
      if (node.body === undefined) {
        replaceNode(node);
        return;
      }
      if (accessibility) {
        stripModifiers(
          node.getStart(sourceFile),
          getChildToken(node, SyntaxKind.ConstructorKeyword).getStart(sourceFile),
        );
      }
      for (const parameter of node.parameters) {
        if (ts.getModifiers(parameter)?.length) {
          throw createStrippingError(
            UNSUPPORTED,
            "TypeScript parameter property is not supported in strip-only mode",
            parameter,
            parameter.name.getStart(sourceFile),
          );
        }
      }
      visitChildren(node);
      return;
    }
    if (ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) {
      rejectGetterParameters(node);
      if (node.body === undefined || (!isPrivate && isAbstract)) {
        replaceNode(node);
        return;
      }
      const hasModifiers = isPrivate ? accessibility : isOverride || accessibility;
      if (hasModifiers) stripModifiers(start, keyStart);
      replaceToken(node.questionToken);
      const isGenerator = ts.isMethodDeclaration(node) && node.asteriskToken !== undefined;
      if (
        !isPrivate &&
        hasModifiers &&
        !isStatic &&
        !hasDecorators(node) &&
        (isHazardKey || isGenerator)
      ) {
        overwrites.set(start, ";");
      }
      visitDecorators(node);
      visit(node.name);
      visitFunction(node);
      return;
    }
    if (ts.isPropertyDeclaration(node)) {
      if (hasModifier(node, SyntaxKind.AccessorKeyword)) {
        if (isAbstract) {
          replaceNode(node);
          return;
        }
        stripModifiers(start, keyStart);
        replaceToken(node.exclamationToken);
        visitDecorators(node);
        visit(node.name);
        replaceAnnotation(node, node.type);
        visit(node.initializer);
        return;
      }
      if (!isPrivate && (hasModifier(node, SyntaxKind.DeclareKeyword) || isAbstract)) {
        replaceNode(node);
        return;
      }
      const isReadonly = hasModifier(node, SyntaxKind.ReadonlyKeyword);
      const hasModifiers = isPrivate
        ? isReadonly || accessibility
        : isReadonly || isOverride || accessibility;
      if (hasModifiers) stripModifiers(start, keyStart);
      replaceToken(node.questionToken);
      replaceToken(node.exclamationToken);
      if (
        !isPrivate &&
        node.initializer === undefined &&
        node.type !== undefined &&
        ts.isIdentifier(node.name) &&
        ["get", "set", "static"].includes(node.name.text)
      ) {
        overwrites.set(getChildToken(node, SyntaxKind.ColonToken).getStart(sourceFile), ";");
      }
      if (!isPrivate && !isStatic && hasModifiers && !hasDecorators(node) && isHazardKey) {
        overwrites.set(start, ";");
      }
      visitDecorators(node);
      visit(node.name);
      replaceAnnotation(node, node.type);
      visit(node.initializer);
      return;
    }
    visitChildren(node);
  };

  const visitDecorators = (node: ts.Node) => {
    if (ts.canHaveDecorators(node)) for (const item of ts.getDecorators(node) ?? []) visit(item);
  };

  const visitClass = (node: ts.ClassLikeDeclaration) => {
    replaceToken(getModifier(node, SyntaxKind.AbstractKeyword));
    for (const clause of node.heritageClauses ?? []) {
      if (clause.token === SyntaxKind.ImplementsKeyword) replaceNode(clause);
    }
    visitDecorators(node);
    replaceAngles(node, node.typeParameters);
    for (const clause of node.heritageClauses ?? []) {
      if (clause.token === SyntaxKind.ExtendsKeyword) for (const item of clause.types) visit(item);
    }
    for (const item of node.members) visitClassMember(item);
  };

  const visitBody = (node: ts.Statement) => {
    visit(node);
    if (isDeclare(node)) overwrites.set(node.getStart(sourceFile), ";");
  };

  const visitChildren = (node: ts.Node) => ts.forEachChild(node, visit);

  const visit = (node: ts.Node | undefined): void => {
    if (node === undefined) return;
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
    if (!VISITED_KINDS.has(node.kind)) {
      visitChildren(node);
      return;
    }
    if (ts.isVariableDeclaration(node)) {
      replaceToken(node.exclamationToken);
      visit(node.name);
      replaceAnnotation(node, node.type);
      visit(node.initializer);
      return;
    }
    if (ts.isParameter(node)) {
      checkParseError(node, false);
      visitDecorators(node);
      visit(node.name);
      replaceToken(node.questionToken);
      replaceAnnotation(node, node.type);
      visit(node.initializer);
      return;
    }
    if (ts.isArrowFunction(node)) {
      if (node.typeParameters !== undefined) {
        const less = getNextLess(node, node.typeParameters);
        const greater = getChildToken(node, SyntaxKind.GreaterThanToken, node.typeParameters.end);
        replace(less, greater.end);
        if (
          hasModifier(node, SyntaxKind.AsyncKeyword) &&
          NEW_LINE.test(text.slice(less, greater.end))
        ) {
          const paren = getNextToken(greater.end);
          if (paren !== undefined) overwrites.set(paren.start, " ");
          overwrites.set(less, "(");
        }
      }
      if (node.type !== undefined) {
        const colon = getChildToken(node, SyntaxKind.ColonToken, node.parameters.end);
        replace(colon.getStart(sourceFile), node.type.end);
        const paren = getChildToken(node, SyntaxKind.CloseParenToken, node.parameters.end);
        const parenStart = paren.getStart(sourceFile);
        if (NEW_LINE.test(text.slice(parenStart, node.equalsGreaterThanToken.getStart()))) {
          replace(parenStart, paren.end);
          const point = text.codePointAt(node.type.end - 1) ?? 0;
          const last = point >= 0xdc00 && point < 0xe000 ? node.type.end - 2 : node.type.end - 1;
          const length = getUtf8Length(text.codePointAt(last) ?? 0);
          overwrites.set(last, `)${" ".repeat(length - 1)}`);
          if (last === node.type.end - 2) overwrites.set(node.type.end - 1, "");
        }
      }
      for (const item of node.parameters) visit(item);
      visit(node.body);
      return;
    }
    if (ts.isReturnStatement(node) || ts.isThrowStatement(node) || ts.isYieldExpression(node)) {
      visit(node.expression);
      fixArrowAsi(node.expression);
      return;
    }
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      if (isDeclare(node)) {
        replaceNode(node);
        fixAsi(node);
        return;
      }
      visitClass(node);
      return;
    }
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isGetAccessor(node) ||
      ts.isSetAccessor(node)
    ) {
      if (isDeclare(node)) {
        replaceNode(node);
        fixAsi(node);
        return;
      }
      rejectGetterParameters(node);
      if (ts.isGetAccessor(node) && ts.isObjectLiteralExpression(node.parent)) {
        const open = getChildToken(node, SyntaxKind.OpenParenToken);
        const close = getChildToken(node, SyntaxKind.CloseParenToken);
        replace(open.end, close.getStart(sourceFile));
        visit(node.name);
        replaceAnnotation(node, node.type);
        visit(node.body);
        return;
      }
      if (ts.isSetAccessor(node) && ts.isObjectLiteralExpression(node.parent)) {
        const first = node.parameters.at(0);
        if (
          first !== undefined &&
          ts.isIdentifier(first.name) &&
          first.name.text === "this" &&
          node.parameters.length > 1
        ) {
          replaceNode(first);
          const comma = getNextToken(first.end);
          if (comma !== undefined) replace(comma.start, comma.end);
          for (const item of node.parameters.slice(1)) visit(item);
        } else {
          for (const item of node.parameters) visit(item);
        }
        visit(node.name);
        replaceAnnotation(node, node.type);
        visit(node.body);
        return;
      }
      visitDecorators(node);
      visit(node.name);
      visitFunction(node);
      return;
    }
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      replaceNode(node);
      fixAsi(node);
      return;
    }
    if (ts.isVariableStatement(node)) {
      if (isDeclare(node)) {
        replaceNode(node);
        fixAsi(node);
        return;
      }
      visitChildren(node);
      return;
    }
    if (ts.isEnumDeclaration(node)) {
      if (isDeclare(node)) {
        replaceNode(node);
        fixAsi(node);
        return;
      }
      throw createStrippingError(
        UNSUPPORTED,
        "TypeScript enum is not supported in strip-only mode",
        node,
        (
          getModifier(node, SyntaxKind.ConstKeyword) ?? getChildToken(node, SyntaxKind.EnumKeyword)
        ).getStart(sourceFile),
      );
    }
    if (ts.isModuleDeclaration(node)) {
      if (isDeclare(node) || isUninstantiated(node)) {
        replaceNode(node);
        fixAsi(node);
        return;
      }
      throw createStrippingError(
        UNSUPPORTED,
        "TypeScript namespace declaration is not supported in strip-only mode",
        node,
        getChildToken(node, SyntaxKind.NamespaceKeyword).getStart(sourceFile),
      );
    }
    if (ts.isImportDeclaration(node)) {
      if (node.importClause?.phaseModifier === SyntaxKind.TypeKeyword) {
        replaceNode(node);
        fixAsi(node);
        return;
      }
      const bindings = node.importClause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const item of bindings.elements) replaceTypeSpecifier(item);
      }
      return;
    }
    if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) {
        replaceNode(node);
        fixAsi(node);
        return;
      }
      const clause = node.exportClause;
      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const item of clause.elements) replaceTypeSpecifier(item);
      }
      return;
    }
    if (ts.isExportAssignment(node)) {
      if (node.isExportEquals === true) {
        throw createStrippingError(
          UNSUPPORTED,
          "TypeScript export assignment is not supported in strip-only mode",
          node,
        );
      }
      visitChildren(node);
      return;
    }
    if (ts.isImportEqualsDeclaration(node)) {
      if (node.isTypeOnly) {
        replaceNode(node);
        fixAsi(node);
        return;
      }
      throw createStrippingError(
        UNSUPPORTED,
        "TypeScript import equals declaration is not supported in strip-only mode",
        node,
      );
    }
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      if (isRegrouping(node)) {
        throw createStrippingError(
          UNSUPPORTED,
          "Type assertions that would change binary expression grouping are not supported in strip-only mode.",
          node,
        );
      }
      replace(node.expression.end, node.end);
      if (!ts.isConstTypeReference(node.type) || ts.isSatisfiesExpression(node)) {
        const keyword = getNextToken(node.expression.end);
        fixAsiInExpression(keyword?.start ?? node.end, node.end);
      }
      visit(node.expression);
      return;
    }
    if (ts.isNonNullExpression(node)) {
      replace(node.end - 1, node.end);
      visit(node.expression);
      return;
    }
    if (ts.isTypeAssertionExpression(node)) {
      throw createStrippingError(
        UNSUPPORTED,
        "The angle-bracket syntax for type assertions, `<T>expr`, is not supported in type strip mode. Instead, use the 'as' syntax: `expr as T`.",
        node,
      );
    }
    if (ts.isExpressionWithTypeArguments(node)) {
      if (node.typeArguments !== undefined) {
        if (ts.isHeritageClause(node.parent)) {
          visit(node.expression);
          replaceAngles(node, node.typeArguments);
          return;
        }
        replace(node.expression.end, node.end);
      }
      visit(node.expression);
      return;
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      visit(node.expression);
      replaceAngles(node, node.typeArguments);
      for (const item of node.arguments ?? []) visit(item);
      return;
    }
    if (ts.isTaggedTemplateExpression(node)) {
      visit(node.tag);
      replaceAngles(node, node.typeArguments);
      visit(node.template);
      return;
    }
    if (ts.isIfStatement(node)) {
      checkParseError(node, false);
      visit(node.expression);
      visitBody(node.thenStatement);
      if (node.elseStatement !== undefined) visitBody(node.elseStatement);
      return;
    }
    if (
      ts.isForStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node)
    ) {
      checkParseError(node, false);
      ts.forEachChild(node, (child) => (child === node.statement ? undefined : visit(child)));
      visitBody(node.statement);
      return;
    }
    if (ts.isCatchClause(node)) {
      visit(node.variableDeclaration);
      visit(node.block);
      return;
    }
    checkParseError(node, false);
    visitChildren(node);
  };

  const replaceTypeSpecifier = (specifier: ts.ImportSpecifier | ts.ExportSpecifier) => {
    if (!specifier.isTypeOnly) return;
    const next = getNextToken(specifier.end);
    replace(
      specifier.getStart(sourceFile),
      next?.kind === SyntaxKind.CommaToken ? next.end : specifier.end,
    );
  };

  const checkModules = (statements: readonly ts.Statement[]) => {
    for (const statement of statements) {
      if (!ts.isModuleDeclaration(statement)) continue;
      const body = statement.body;
      if (body !== undefined && ts.isModuleBlock(body)) checkModules(body.statements);
      if (ts.isStringLiteral(statement.name) || statement.name.text === "global") continue;
      if ((statement.flags & ts.NodeFlags.GlobalAugmentation) !== 0) continue;
      const keyword = statement
        .getChildren(sourceFile)
        .find(
          (child) =>
            child.kind === SyntaxKind.ModuleKeyword || child.kind === SyntaxKind.NamespaceKeyword,
        );
      if (keyword?.kind === SyntaxKind.ModuleKeyword) {
        throw createStrippingError(
          UNSUPPORTED,
          "`module` keyword is not supported. Use `namespace` instead.",
          statement,
          keyword.getStart(sourceFile),
          statement.name.end,
        );
      }
    }
  };

  checkModules(sourceFile.statements);
  for (const item of sourceFile.statements) visit(item);
  if (speculative !== undefined) {
    throw new TlaTypeScriptError(
      `tla-ts can't tell how Node treats ${getSyntaxName(speculative)} inside ${getSpeculativeRegion(speculative)}`,
      speculative,
    );
  }
  if (replacements.length === 0 && overwrites.size === 0) return text;
  const units = new Uint16Array(text.length);
  for (let index = 0; index < text.length; index++) units[index] = text.charCodeAt(index);
  for (const entry of replacements) {
    for (let index = entry[0]; index < entry[1]; index += 1) {
      const point = text.codePointAt(index) ?? 0;
      if (point > 0xffff) {
        units[index] = SPACE_UNIT;
        units[index + 1] = BOM_UNIT;
        index += 1;
      } else if (!isKept(point)) {
        units[index] = getBlank(point);
      }
    }
  }
  const parts: string[] = [];
  let start = 0;
  for (const index of [...overwrites.keys()].sort((left, right) => left - right)) {
    parts.push(getUnitsText(units, start, index), overwrites.get(index) ?? "");
    start = index + 1;
  }
  parts.push(getUnitsText(units, start, units.length));
  return parts.join("");
};
