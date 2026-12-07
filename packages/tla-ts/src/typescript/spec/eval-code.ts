import ts from "@typescript/typescript6";
import type { CodeDefinition } from "./code-tree";
import { getOuterParts, isReference } from "./locals";

export interface EvalKey {
  source: string;
  isStrict: boolean;
  isInFunction: boolean;
  hasSuperProperty: boolean;
  hasSuperCall: boolean;
  privateNames: readonly string[];
}

export type EvalParse =
  | { kind: "rejected" }
  | { kind: "parsed"; sourceFile: ts.SourceFile }
  | { kind: "unknown" };

export type FunctionParse =
  | { kind: "rejected" }
  | { kind: "parsed"; node: ts.FunctionExpression }
  | { kind: "unknown" };

export type EvalSource =
  | { kind: "rejected"; key: EvalKey }
  | { kind: "parsed"; key: EvalKey; sourceFile: ts.SourceFile };

export type FunctionKind = "normal" | "generator" | "async" | "asyncGenerator";

export interface FunctionKey {
  kind: FunctionKind;
  params: string;
  body: string;
}

export type FunctionSource =
  | { kind: "rejected"; key: FunctionKey }
  | { kind: "parsed"; key: FunctionKey; node: ts.FunctionExpression };

export interface EvalSources {
  sources: readonly EvalSource[];
  functions: readonly FunctionSource[];
  ancestors: ReadonlySet<ts.Node>;
  hasCalls: boolean;
}

interface EvalScope {
  isStrict: boolean;
  isInFunction: boolean;
  hasSuperProperty: boolean;
  hasSuperCall: boolean;
  privateNames: readonly string[];
}

export const hasUseStrict = (statements: readonly ts.Statement[]) => {
  for (const statement of statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression))
      return false;
    if (statement.expression.getText().slice(1, -1) === "use strict") return true;
  }
  return false;
};

export const isDirectEval = (node: ts.Node) => {
  if (!ts.isCallExpression(node) || node.questionDotToken !== undefined) return false;
  let callee: ts.Expression = node.expression;
  while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
  return ts.isIdentifier(callee) && callee.text === "eval";
};

const getConstantString = (node: ts.Expression): string | undefined => {
  if (ts.isParenthesizedExpression(node)) return getConstantString(node.expression);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.PlusToken) {
    return undefined;
  }
  const left = getConstantString(node.left);
  const right = getConstantString(node.right);
  return left === undefined || right === undefined ? undefined : left + right;
};

const FUNCTION_KINDS = new Map<string, FunctionKind>([
  ["Function", "normal"],
  ["GeneratorFunction", "generator"],
  ["AsyncFunction", "async"],
  ["AsyncGeneratorFunction", "asyncGenerator"],
]);

const getCalleeName = (node: ts.Expression): string | undefined => {
  if (ts.isParenthesizedExpression(node)) return getCalleeName(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    return getCalleeName(node.right);
  }
  if (ts.isIdentifier(node)) return node.text;
  return ts.isPropertyAccessExpression(node) ? node.name.text : undefined;
};

const getEvalAliases = (sourceFile: ts.SourceFile) => {
  const aliases = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      getCalleeName(node.initializer) === "eval"
    ) {
      aliases.add(node.name.text);
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      getCalleeName(node.right) === "eval"
    ) {
      aliases.add(node.left.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return aliases;
};

const getFunctionCall = (node: ts.CallExpression | ts.NewExpression) => {
  const callee = node.expression;
  const isCall =
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === "call";
  const name = getCalleeName(isCall ? callee.expression : callee);
  const kind = name === undefined ? undefined : FUNCTION_KINDS.get(name);
  const args = node.arguments ?? [];
  return kind === undefined ? undefined : { kind, args: isCall ? args.slice(1) : args };
};

const getPrivateNames = (node: ts.ClassLikeDeclaration) =>
  node.members.flatMap((member) =>
    member.name !== undefined && ts.isPrivateIdentifier(member.name) ? [member.name.text] : [],
  );

const getBody = (node: ts.SignatureDeclaration) =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isAccessor(node) ||
  ts.isConstructorDeclaration(node)
    ? node.body
    : undefined;

export const isStrictScope = (node: ts.Node) => {
  if (ts.isClassLike(node)) return true;
  const body = ts.isFunctionLike(node) ? getBody(node) : undefined;
  return body !== undefined && ts.isBlock(body) && hasUseStrict(body.statements);
};

const hasImportCall = (node: ts.Node): boolean =>
  (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) ||
  (ts.forEachChild(node, hasImportCall) ?? false);

const isMethodLike = (node: ts.Node) =>
  ts.isMethodDeclaration(node) || ts.isAccessor(node) || ts.isConstructorDeclaration(node);

export const getContainsArguments = (node: ts.Node): boolean => {
  if (ts.isIdentifier(node)) return node.text === "arguments" && isReference(node);
  const outer = getOuterParts(node);
  if (outer !== undefined) return outer.some(getContainsArguments);
  return (
    ts.forEachChild(node, (child) => (getContainsArguments(child) ? true : undefined)) ?? false
  );
};

const getEvalKey = (call: ts.CallExpression, source: string, outer: EvalScope): EvalKey => {
  let isStrict = outer.isStrict;
  let thisScope: Omit<EvalScope, "isStrict" | "privateNames"> | undefined;
  const privateNames = [...outer.privateNames];
  let child: ts.Node = call;
  for (let node = call.parent; !ts.isSourceFile(node); node = node.parent) {
    if (isStrictScope(node)) isStrict = true;
    if (ts.isClassLike(node) && node.members.some((member) => member === child)) {
      privateNames.push(...getPrivateNames(node));
    }
    if (thisScope === undefined) {
      if (ts.isPropertyDeclaration(node) && node.initializer === child) {
        thisScope = { isInFunction: true, hasSuperProperty: true, hasSuperCall: false };
      } else if (ts.isClassStaticBlockDeclaration(node)) {
        thisScope = { isInFunction: true, hasSuperProperty: true, hasSuperCall: false };
      } else if (ts.isFunctionLike(node) && !ts.isArrowFunction(node)) {
        thisScope = {
          isInFunction: true,
          hasSuperProperty: isMethodLike(node),
          hasSuperCall:
            ts.isConstructorDeclaration(node) &&
            (node.parent.heritageClauses ?? []).some(
              (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
            ),
        };
      }
    }
    child = node;
  }
  const scope = thisScope ?? outer;
  return {
    source,
    isStrict,
    isInFunction: scope.isInFunction,
    hasSuperProperty: scope.hasSuperProperty,
    hasSuperCall: scope.hasSuperCall,
    privateNames: [...new Set(privateNames)].sort(),
  };
};

const getKeyText = (key: EvalKey | FunctionKey) => JSON.stringify(key);

const GLOBAL_SCOPE: EvalScope = {
  isStrict: false,
  isInFunction: false,
  hasSuperProperty: false,
  hasSuperCall: false,
  privateNames: [],
};

export const getEvalSources = (
  files: readonly { sourceFile: ts.SourceFile; kind: string }[],
  parse: (source: string, isStrict: boolean) => EvalParse,
  parseFunction: (key: FunctionKey) => FunctionParse,
): EvalSources => {
  const sources = new Map<string, EvalSource>();
  const functions = new Map<string, FunctionSource>();
  const ancestors = new Set<ts.Node>();
  let hasCalls = false;
  const visitFile = (sourceFile: ts.SourceFile, outer: EvalScope) => {
    const aliases = sourceFile.text.includes("eval")
      ? getEvalAliases(sourceFile)
      : new Set<string>();
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && isDirectEval(node)) {
        hasCalls = true;
        for (let ancestor: ts.Node = node; !ts.isSourceFile(ancestor); ancestor = ancestor.parent) {
          ancestors.add(ancestor);
        }
        const source =
          node.arguments.length === 0 ? undefined : getConstantString(node.arguments[0]);
        if (source !== undefined) addSource(getEvalKey(node, source, outer));
      } else if (ts.isCallExpression(node)) {
        const name = getCalleeName(node.expression);
        if (
          name === "eval" ||
          (ts.isIdentifier(node.expression) && aliases.has(node.expression.text))
        ) {
          hasCalls = true;
          const source =
            node.arguments.length === 0 ? undefined : getConstantString(node.arguments[0]);
          if (source !== undefined) addSource({ source, ...GLOBAL_SCOPE });
        }
      }
      const call =
        ts.isCallExpression(node) || ts.isNewExpression(node) ? getFunctionCall(node) : undefined;
      if (call !== undefined) {
        hasCalls = true;
        const strings = call.args.map(getConstantString);
        if (strings.every((text) => text !== undefined)) {
          addFunction({
            kind: call.kind,
            params: strings.slice(0, -1).join(","),
            body: strings.at(-1) ?? "",
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  };
  const addFunction = (key: FunctionKey) => {
    const text = getKeyText(key);
    if (functions.has(text)) return;
    const parsed = parseFunction(key);
    if (parsed.kind === "unknown" || (parsed.kind === "parsed" && hasImportCall(parsed.node))) {
      return;
    }
    if (parsed.kind === "rejected") {
      functions.set(text, { kind: "rejected", key });
      return;
    }
    functions.set(text, { kind: "parsed", key, node: parsed.node });
    visitFile(parsed.node.getSourceFile(), GLOBAL_SCOPE);
  };
  const addSource = (key: EvalKey) => {
    const text = getKeyText(key);
    if (sources.has(text)) return;
    const parsed = parse(key.source, key.isStrict);
    if (
      parsed.kind === "unknown" ||
      (parsed.kind === "parsed" && hasImportCall(parsed.sourceFile))
    ) {
      return;
    }
    if (parsed.kind === "rejected") {
      const isContextual =
        (key.isInFunction && /\bnew\b/.test(key.source)) ||
        ((key.hasSuperProperty || key.hasSuperCall) && /\bsuper\b/.test(key.source)) ||
        (key.privateNames.length > 0 && key.source.includes("#"));
      if (!isContextual) sources.set(text, { kind: "rejected", key });
      return;
    }
    sources.set(text, { kind: "parsed", key, sourceFile: parsed.sourceFile });
    visitFile(parsed.sourceFile, {
      ...key,
      isStrict: key.isStrict || hasUseStrict(parsed.sourceFile.statements),
    });
  };
  for (const file of files) {
    if (!/eval|Function/.test(file.sourceFile.text)) continue;
    visitFile(file.sourceFile, {
      isStrict: file.kind === "module" || hasUseStrict(file.sourceFile.statements),
      isInFunction: file.kind === "commonjs",
      hasSuperProperty: false,
      hasSuperCall: false,
      privateNames: [],
    });
  }
  return {
    sources: [...sources.values()],
    functions: [...functions.values()],
    ancestors,
    hasCalls,
  };
};

export type EvalEntry =
  | { kind: "rejected"; key: EvalKey }
  | {
      kind: "compiled";
      key: EvalKey;
      name: string;
      isStrict: boolean;
      hasBody: boolean;
      containsArguments: boolean;
    };

export type FunctionEntry =
  | { kind: "rejected"; key: FunctionKey }
  | { kind: "compiled"; key: FunctionKey; code: string; production: string };

const getUnits = (text: string) =>
  `<<${Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)).join(", ")}>>`;

const getBool = (isTrue: boolean) => (isTrue ? "TRUE" : "FALSE");

const getKey = (key: EvalKey) =>
  `[goal |-> "eval", source |-> ${getUnits(key.source)}, strict |-> ${getBool(key.isStrict)}, newTarget |-> ${getBool(key.isInFunction)}, superProperty |-> ${getBool(key.hasSuperProperty)}, superCall |-> ${getBool(key.hasSuperCall)}, privateNames |-> {${key.privateNames.map(getUnits).join(", ")}}]`;

const getFunctionKey = (key: FunctionKey) =>
  `[goal |-> "${key.kind}", params |-> ${getUnits(key.params)}, body |-> ${getUnits(key.body)}]`;

export const getEvalDefinitions = (
  entries: readonly EvalEntry[],
  functions: readonly FunctionEntry[],
): CodeDefinition[] => {
  const compiled = entries.flatMap((entry) => (entry.kind === "compiled" ? [entry] : []));
  const compiledFunctions = functions.flatMap((entry) =>
    entry.kind === "compiled" ? [entry] : [],
  );
  const functionParses = functions.map(
    (entry) =>
      `(${getFunctionKey(entry.key)} :> ${
        entry.kind === "rejected"
          ? "[ok |-> FALSE]"
          : `[ok |-> TRUE, production |-> "${entry.production}", code |-> ${compiledFunctions.indexOf(entry) + 1}]`
      })`,
  );
  const parses = entries.map(
    (entry) =>
      `(${getKey(entry.key)} :> ${
        entry.kind === "rejected"
          ? "[ok |-> FALSE]"
          : `[ok |-> TRUE, strict |-> ${getBool(entry.isStrict)}, hasBody |-> ${getBool(entry.hasBody)}, containsArguments |-> ${getBool(entry.containsArguments)}, code |-> ${compiled.indexOf(entry) + 1}]`
      })`,
  );
  return [
    {
      name: "EvalParses",
      arity: 0,
      text: `EvalParses ==\n  ${parses.length === 0 ? "<<>>" : parses.join("\n  @@ ")}`,
    },
    {
      name: "EvalRun",
      arity: 3,
      text: `EvalRun(s, ctx, code) ==\n  ${
        compiled.length === 0
          ? `Assert(FALSE, "tla-ts can't run eval code that the program doesn't compile")`
          : `CASE ${compiled.map((entry, index) => `code = ${index + 1} -> ${entry.name}(s, ctx)`).join("\n    [] ")}`
      }`,
    },
    {
      name: "EvalPerform",
      arity: 5,
      text: `EvalPerform(s, ctx, x, strictCaller, direct) ==
  IF ~IsString(x) THEN Ok(s, x) ELSE
  LET thisEnv == IF direct THEN E(s, GetThisEnvironment(s, ctx.lex)) ELSE E(s, s.globalEnv)
      inFunction == thisEnv.kind = "function"
      fn == IF inFunction THEN O(s, thisEnv.fn).slots ELSE Empty
      key == [goal |-> "eval", source |-> x.value, strict |-> strictCaller, newTarget |-> inFunction,
              superProperty |-> inFunction /\\ HasSuperBinding(s, GetThisEnvironment(s, ctx.lex)),
              superCall |-> inFunction /\\ fn.ctorKind = "derived",
              privateNames |-> IF direct THEN PrivateNamesIn(ctx.priv) ELSE {}]
  IN IF key \\notin DOMAIN EvalParses THEN Assert(FALSE, "tla-ts can't run eval of a string that the program doesn't spell out")
  ELSE LET parsed == EvalParses[key] IN
  IF ~parsed.ok THEN ThrowError(s, "SyntaxError")
  ELSE IF ~parsed.hasBody THEN Ok(s, Undefined)
  ELSE IF inFunction /\\ fn.initializerName # Empty /\\ parsed.containsArguments THEN ThrowError(s, "SyntaxError")
  ELSE
  LET lex == AllocEnv([s EXCEPT !.evalCount = @ + 1],
                      [kind |-> "declarative", outer |-> IF direct THEN ctx.lex ELSE s.globalEnv, b |-> <<>>,
                       parse |-> s.evalCount + 1])
      var == IF parsed.strict THEN lex.e ELSE IF direct THEN ctx.var ELSE s.globalEnv
  IN EvalRun(lex.s, IF direct THEN Context(lex.e, var, ctx.priv, ctx.fn) ELSE Context(lex.e, var, NoPrivateEnvironment, Null), parsed.code)`,
    },
    {
      name: "FunctionParses",
      arity: 0,
      text: `FunctionParses ==\n  ${functionParses.length === 0 ? "<<>>" : functionParses.join("\n  @@ ")}`,
    },
    {
      name: "FunctionCode",
      arity: 1,
      text: `FunctionCode(code) ==\n  ${
        compiledFunctions.length === 0
          ? `Assert(FALSE, "tla-ts can't run a function that the program doesn't compile")`
          : `CASE ${compiledFunctions.map((entry, index) => `code = ${index + 1} -> ${entry.code}`).join("\n    [] ")}`
      }`,
    },
    {
      name: "DynamicFunctionCreate",
      arity: 5,
      // Deviation from JS.tla: each call parses anew, so its tagged templates get objects of their own.
      text: `DynamicFunctionCreate(s, constructor, newTarget, kind, args) ==
  LET nt == IF newTarget = Undefined THEN constructor ELSE newTarget
      params == IF args = <<>> THEN <<>> ELSE SubSeq(args, 1, Len(args) - 1)
      strings == ToStrings(s, params, <<>>)
  IN IF IsAbrupt(strings) THEN strings ELSE
  LET body == ToStr(strings.s, IF args = <<>> THEN EmptyStr ELSE args[Len(args)]) IN
  IF IsAbrupt(body) THEN body ELSE
  LET key == [goal |-> kind, params |-> JoinWithCommas(Val(strings)), body |-> Val(body).value] IN
  IF key \\notin DOMAIN FunctionParses THEN Assert(FALSE, "tla-ts can't run Function of a string that the program doesn't spell out")
  ELSE LET parsed == FunctionParses[key] IN
  IF ~parsed.ok THEN ThrowError(body.s, "SyntaxError") ELSE
  LET fallback == CASE kind = "normal" -> "FunctionPrototype"
                    [] kind = "generator" -> "GeneratorFunctionPrototype"
                    [] kind = "async" -> "AsyncFunctionPrototype"
                    [] OTHER -> "AsyncGeneratorFunctionPrototype"
      proto == GetPrototypeFromConstructor(body.s, nt, fallback)
  IN IF IsAbrupt(proto) THEN proto ELSE
     LET env == AllocEnv([proto.s EXCEPT !.evalCount = @ + 1],
                         [kind |-> "declarative", outer |-> proto.s.globalEnv, b |-> <<>>, parse |-> proto.s.evalCount + 1])
         f == CodeFunctionCreate(env.s, Val(proto), FunctionCode(parsed.code), FALSE, env.e, NoPrivateEnvironment)
         s1 == SetFunctionName(f.s, f.v, Str(${getUnits("anonymous")}), <<>>)
     IN Ok(GiveFunctionPrototype(s1, parsed.production, f.v), f.v)`,
    },
  ];
};
