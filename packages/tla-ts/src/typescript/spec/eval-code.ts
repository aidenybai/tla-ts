import ts from "@typescript/typescript6";
import { TlaInvariantError } from "../../errors";
import { applyFunction, getNormalizedSetElements, type Value } from "../../values";
import type { CodeDefinition } from "./code-tree";
import { getOuterParts, isReference } from "./locals";
import { getUnitsOf, getUnitsText } from "./units";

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

type EvalSource =
  | { kind: "rejected"; key: EvalKey }
  | { kind: "unknown"; key: EvalKey }
  | { kind: "parsed"; key: EvalKey; sourceFile: ts.SourceFile };

type AgentSource =
  | { kind: "rejected"; source: string }
  | { kind: "unknown"; source: string }
  | { kind: "parsed"; source: string; sourceFile: ts.SourceFile };

type FunctionKind = "normal" | "generator" | "async" | "asyncGenerator";

export interface FunctionKey {
  kind: FunctionKind;
  params: string;
  body: string;
}

type FunctionSource =
  | { kind: "rejected"; key: FunctionKey }
  | { kind: "unknown"; key: FunctionKey }
  | { kind: "parsed"; key: FunctionKey; node: ts.FunctionExpression };

export type LearnedSource =
  | { kind: "eval"; key: EvalKey }
  | { kind: "function"; key: FunctionKey }
  | { kind: "agent"; source: string }
  | { kind: "group" };

export interface EvalSources {
  sources: readonly EvalSource[];
  functions: readonly FunctionSource[];
  agents: readonly AgentSource[];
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

const findArgumentsChild = (child: ts.Node): true | undefined =>
  getContainsArguments(child) ? true : undefined;

export const getContainsArguments = (node: ts.Node): boolean => {
  if (ts.isIdentifier(node)) return node.text === "arguments" && isReference(node);
  if (node.kind <= ts.SyntaxKind.LastToken) return false;
  const outer = getOuterParts(node);
  if (outer !== undefined) return outer.some(getContainsArguments);
  return ts.forEachChild(node, findArgumentsChild) ?? false;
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

const FUNCTION_GOALS: readonly FunctionKind[] = ["normal", "generator", "async", "asyncGenerator"];

export const getLearnedSource = (key: Value | undefined): LearnedSource => {
  if (key === undefined) return { kind: "group" };
  const goal = applyFunction(key, "goal");
  if (goal === "agent") {
    return { kind: "agent", source: getUnitsText(applyFunction(key, "source")) };
  }
  if (goal === "eval") {
    return {
      kind: "eval",
      key: {
        source: getUnitsText(applyFunction(key, "source")),
        isStrict: applyFunction(key, "strict") === true,
        isInFunction: applyFunction(key, "newTarget") === true,
        hasSuperProperty: applyFunction(key, "superProperty") === true,
        hasSuperCall: applyFunction(key, "superCall") === true,
        privateNames: getNormalizedSetElements(applyFunction(key, "privateNames"), true)
          .map(getUnitsText)
          .sort(),
      },
    };
  }
  const kind = FUNCTION_GOALS.find((functionGoal) => functionGoal === goal);
  if (kind === undefined) throw new TlaInvariantError("An eval key must have a goal JS.tla parses");
  return {
    kind: "function",
    key: {
      kind,
      params: getUnitsText(applyFunction(key, "params")),
      body: getUnitsText(applyFunction(key, "body")),
    },
  };
};

const GLOBAL_SCOPE: EvalScope = {
  isStrict: false,
  isInFunction: false,
  hasSuperProperty: false,
  hasSuperCall: false,
  privateNames: [],
};

export const getEvalSources = (
  files: readonly { sourceFile: ts.SourceFile; kind: string }[],
  parse: (key: EvalKey) => EvalParse,
  parseFunction: (key: FunctionKey) => FunctionParse,
  parseAgent: (source: string) => EvalParse,
  learned: readonly LearnedSource[],
): EvalSources => {
  const sources = new Map<string, EvalSource>();
  const functions = new Map<string, FunctionSource>();
  const agents = new Map<string, AgentSource>();
  const ancestors = new Set<ts.Node>();
  let hasCalls = learned.length > 0;
  const visitFile = (sourceFile: ts.SourceFile, outer: EvalScope) => {
    const text = sourceFile.text;
    const hasEvalText = /\beval\b|\\u/.test(text);
    const hasFunctionText =
      /\b(?:Function|GeneratorFunction|AsyncFunction|AsyncGeneratorFunction)\b|\\u/.test(text);
    if (!hasEvalText && !hasFunctionText) return;
    const aliases = hasEvalText ? getEvalAliases(sourceFile) : new Set<string>();
    const visit = (node: ts.Node): void => {
      const kind = node.kind;
      if (kind <= ts.SyntaxKind.LastToken) return;
      if (ts.isCallExpression(node)) {
        if (hasEvalText) {
          if (isDirectEval(node)) {
            hasCalls = true;
            for (
              let ancestor: ts.Node = node;
              !ts.isSourceFile(ancestor);
              ancestor = ancestor.parent
            ) {
              ancestors.add(ancestor);
            }
            const source =
              node.arguments.length === 0 ? undefined : getConstantString(node.arguments[0]);
            if (source !== undefined) addSource(getEvalKey(node, source, outer));
          } else {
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
        }
        if (hasFunctionText) {
          const call = getFunctionCall(node);
          if (call !== undefined) {
            hasCalls = true;
            const strings = call.args.map(getConstantString);
            if (strings.every((part) => part !== undefined)) {
              addFunction({
                kind: call.kind,
                params: strings.slice(0, -1).join(","),
                body: strings.at(-1) ?? "",
              });
            }
          }
        }
      } else if (hasFunctionText && ts.isNewExpression(node)) {
        const call = getFunctionCall(node);
        if (call !== undefined) {
          hasCalls = true;
          const strings = call.args.map(getConstantString);
          if (strings.every((part) => part !== undefined)) {
            addFunction({
              kind: call.kind,
              params: strings.slice(0, -1).join(","),
              body: strings.at(-1) ?? "",
            });
          }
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
    if (parsed.kind !== "parsed" || hasImportCall(parsed.node)) {
      functions.set(
        text,
        parsed.kind === "rejected" ? { kind: "rejected", key } : { kind: "unknown", key },
      );
      return;
    }
    functions.set(text, { kind: "parsed", key, node: parsed.node });
    visitFile(parsed.node.getSourceFile(), GLOBAL_SCOPE);
  };
  const addSource = (key: EvalKey) => {
    const text = getKeyText(key);
    if (sources.has(text)) return;
    const parsed = parse(key);
    if (parsed.kind !== "parsed" || hasImportCall(parsed.sourceFile)) {
      sources.set(
        text,
        parsed.kind === "rejected" ? { kind: "rejected", key } : { kind: "unknown", key },
      );
      return;
    }
    sources.set(text, { kind: "parsed", key, sourceFile: parsed.sourceFile });
    visitFile(parsed.sourceFile, {
      ...key,
      isStrict: key.isStrict || hasUseStrict(parsed.sourceFile.statements),
    });
  };
  for (const file of files) {
    if (
      !/\b(?:eval|Function|GeneratorFunction|AsyncFunction|AsyncGeneratorFunction)\b|\\u/.test(
        file.sourceFile.text,
      )
    ) {
      continue;
    }
    visitFile(file.sourceFile, {
      isStrict: file.kind === "module" || hasUseStrict(file.sourceFile.statements),
      isInFunction: file.kind === "commonjs",
      hasSuperProperty: false,
      hasSuperCall: false,
      privateNames: [],
    });
  }
  const addAgent = (source: string) => {
    if (agents.has(source)) return;
    const parsed = parseAgent(source);
    if (parsed.kind !== "parsed" || hasImportCall(parsed.sourceFile)) {
      agents.set(
        source,
        parsed.kind === "rejected" ? { kind: "rejected", source } : { kind: "unknown", source },
      );
      return;
    }
    agents.set(source, { kind: "parsed", source, sourceFile: parsed.sourceFile });
    visitFile(parsed.sourceFile, {
      ...GLOBAL_SCOPE,
      isStrict: hasUseStrict(parsed.sourceFile.statements),
    });
  };
  for (const source of learned) {
    if (source.kind === "eval") addSource(source.key);
    if (source.kind === "function") addFunction(source.key);
    if (source.kind === "agent") addAgent(source.source);
  }
  return {
    sources: [...sources.values()],
    functions: [...functions.values()],
    agents: [...agents.values()],
    ancestors,
    hasCalls,
  };
};

export type EvalEntry =
  | { kind: "rejected"; key: EvalKey }
  | { kind: "unknown"; key: EvalKey }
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
  | { kind: "unknown"; key: FunctionKey }
  | { kind: "compiled"; key: FunctionKey; code: string; production: string };

export type AgentEntry =
  | { kind: "rejected"; source: string }
  | { kind: "unknown"; source: string }
  | { kind: "compiled"; source: string; name: string };

const getBool = (isTrue: boolean) => (isTrue ? "TRUE" : "FALSE");

const getKey = (key: EvalKey) =>
  `[goal |-> "eval", source |-> ${getUnitsOf(key.source)}, strict |-> ${getBool(key.isStrict)}, newTarget |-> ${getBool(key.isInFunction)}, superProperty |-> ${getBool(key.hasSuperProperty)}, superCall |-> ${getBool(key.hasSuperCall)}, privateNames |-> {${key.privateNames.map(getUnitsOf).join(", ")}}]`;

const getAgentKey = (source: string) => `[goal |-> "agent", source |-> ${getUnitsOf(source)}]`;

export const LEARN_EVAL: CodeDefinition = {
  name: "LearnEval",
  arity: 2,
  text: "LearnEval(key, message) == Assert(FALSE, message)",
};

export const getAgentDefinitions = (
  agents: readonly AgentEntry[],
  learned: readonly LearnedSource[],
): CodeDefinition[] => {
  const compiled = agents.flatMap((entry) => (entry.kind === "compiled" ? [entry] : []));
  const parses = agents.flatMap((entry) =>
    entry.kind === "unknown"
      ? []
      : `(${getAgentKey(entry.source)} :> ${
          entry.kind === "rejected"
            ? "[ok |-> FALSE]"
            : `[ok |-> TRUE, code |-> ${compiled.indexOf(entry) + 1}]`
        })`,
  );
  return [
    {
      name: "AgentParses",
      arity: 0,
      text: `AgentParses ==\n  ${parses.length === 0 ? "<<>>" : parses.join("\n  @@ ")}`,
    },
    {
      name: "AgentRun",
      arity: 2,
      text: `AgentRun(s, code) ==\n  ${
        compiled.length === 0
          ? `Assert(FALSE, "tla-ts can't run an agent's script that the program doesn't compile")`
          : `CASE ${compiled.map((entry, index) => `code = ${index + 1} -> ${entry.name}(s)`).join("\n    [] ")}`
      }`,
    },
    {
      name: "AgentScript",
      arity: 2,
      text: `AgentScript(s, source) ==
  LET key == [goal |-> "agent", source |-> source] IN
  IF key \\notin DOMAIN AgentParses THEN ${getMiss(
    "key",
    "Len(key.source)",
    agents.flatMap((entry) => (entry.kind === "unknown" ? [getAgentKey(entry.source)] : [])),
    "$262.agent.start",
    learned,
  )}
  ELSE IF ~AgentParses[key].ok THEN ThrowError(s, "SyntaxError")
  ELSE AgentRun(s, AgentParses[key].code)`,
    },
  ];
};

const getFunctionKey = (key: FunctionKey) =>
  `[goal |-> "${key.kind}", params |-> ${getUnitsOf(key.params)}, body |-> ${getUnitsOf(key.body)}]`;

const MOST_LEARNED_SOURCES = 64;

const MOST_LEARNED_UNITS = 65_536;

const getLearnedUnits = (source: LearnedSource) =>
  source.kind === "eval"
    ? source.key.source.length
    : source.kind === "function"
      ? source.key.params.length + source.key.body.length
      : source.kind === "agent"
        ? source.source.length
        : 0;

const getMiss = (
  key: string,
  size: string,
  unknown: readonly string[],
  name: string,
  learned: readonly LearnedSource[],
) => {
  const units = learned.reduce((total, source) => total + getLearnedUnits(source), 0);
  return `IF ${key} \\in {${unknown.join(", ")}} THEN Assert(FALSE, "tla-ts can't run ${name} of a string that TypeScript can't parse or that calls import()")
  ELSE ${
    learned.length < MOST_LEARNED_SOURCES
      ? `IF ${size} > ${MOST_LEARNED_UNITS - units} THEN Assert(FALSE, "tla-ts can't run eval or Function of strings that the program builds as it runs, past ${MOST_LEARNED_UNITS} code units in all")
  ELSE LearnEval(${key}, "tla-ts can't run ${name} of a string that the program doesn't spell out")`
      : `Assert(FALSE, "tla-ts can't run eval or Function of more than ${MOST_LEARNED_SOURCES} strings that the program builds as it runs")`
  }`;
};

export const getEvalDefinitions = (
  entries: readonly EvalEntry[],
  functions: readonly FunctionEntry[],
  learned: readonly LearnedSource[],
): CodeDefinition[] => {
  const compiled = entries.flatMap((entry) => (entry.kind === "compiled" ? [entry] : []));
  const compiledFunctions = functions.flatMap((entry) =>
    entry.kind === "compiled" ? [entry] : [],
  );
  const functionParses = functions.flatMap((entry) =>
    entry.kind === "unknown"
      ? []
      : `(${getFunctionKey(entry.key)} :> ${
          entry.kind === "rejected"
            ? "[ok |-> FALSE]"
            : `[ok |-> TRUE, production |-> "${entry.production}", code |-> ${compiledFunctions.indexOf(entry) + 1}]`
        })`,
  );
  const parses = entries.flatMap((entry) =>
    entry.kind === "unknown"
      ? []
      : `(${getKey(entry.key)} :> ${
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
  IN IF key \\notin DOMAIN EvalParses THEN ${getMiss(
    "key",
    "Len(key.source)",
    entries.flatMap((entry) => (entry.kind === "unknown" ? [getKey(entry.key)] : [])),
    "eval",
    learned,
  )}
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
  IF key \\notin DOMAIN FunctionParses THEN ${getMiss(
    "key",
    "Len(key.params) + Len(key.body)",
    functions.flatMap((entry) => (entry.kind === "unknown" ? [getFunctionKey(entry.key)] : [])),
    "Function",
    learned,
  )}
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
         s1 == SetFunctionName(f.s, f.v, Str(${getUnitsOf("anonymous")}), <<>>)
     IN Ok(GiveFunctionPrototype(s1, parsed.production, f.v), f.v)`,
    },
  ];
};
