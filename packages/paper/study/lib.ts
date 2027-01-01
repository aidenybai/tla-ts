import { build } from "esbuild";
import ts from "typescript";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export const HARNESSES = join(import.meta.dirname, "../../conformance/tests/npm-packages");

const RENDER = `
const __render = (value, seen = new Map()) => {
  if (value === null || typeof value !== "object")
    return typeof value === "function" ? "fn" : typeof value === "string" ? JSON.stringify(value)
      : typeof value === "bigint" ? value + "n" : Object.is(value, -0) ? "-0" : String(value);
  if (seen.has(value)) return "#" + seen.get(value);
  seen.set(value, seen.size);
  if (value instanceof Date) return "Date(" + value.getTime() + ")";
  if (value instanceof URL) return "URL(" + value.href + ")";
  if (value instanceof RegExp) return String(value) + value.lastIndex;
  if (typeof value.getState === "function") return "store" + __render(value.getState(), seen);
  if (typeof value.dump === "function")
    return "cache" + __render(value.dump().map((entry) => [entry[0], entry[1].value]), seen);
  if (value instanceof Map) return "Map" + __render([...value], seen);
  if (value instanceof Set) return "Set" + __render([...value], seen);
  if (Array.isArray(value)) return "[" + value.map((item) => __render(item, seen)).join() + "]";
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null
      && Reflect.ownKeys(value).length > 40) return "opaque";
  return "{" + Reflect.ownKeys(value).map((key) => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    return String(key) + ":" + ("value" in property ? __render(property.value, seen) : "accessor");
  }).join() + "}";
};`;

export const readHarness = (file) => {
  const program = ts.createProgram([file], {
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    noEmit: true,
    types: [],
    allowImportingTsExtensions: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const variables = [];
  const actions = [];
  const invariants = [];
  const listValues = (type) => {
    if (type.isUnion()) return type.types.flatMap(listValues);
    if (type.isStringLiteral() || type.isNumberLiteral()) return [type.value];
    if (type.flags & ts.TypeFlags.BooleanLiteral) return [type.intrinsicName === "true"];
    if (type.flags & ts.TypeFlags.Undefined) return [undefined];
    if (type.flags & ts.TypeFlags.Null) return [null];
    if (type.flags & ts.TypeFlags.Number) return [-3, -2, -1, 0, 1, 2, 3];
    if (type.flags & ts.TypeFlags.String) return ["", "a", "b"];
    throw new Error(`unsupported parameter type ${checker.typeToString(type)}`);
  };
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const isExported = statement.modifiers?.some(
      (item) => item.kind === ts.SyntaxKind.ExportKeyword,
    );
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue;
      const name = declaration.name.text;
      const signature = checker.getTypeAtLocation(declaration.name).getCallSignatures()[0];
      if (!isExported || !signature) {
        variables.push(name);
        continue;
      }
      const isVoid = signature.getReturnType().flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined);
      if (!isVoid && signature.parameters.length === 0) invariants.push(name);
      else if (!isVoid) throw new Error(`${name} is an invariant with parameters`);
      else {
        const domains = signature.parameters.map((parameter) => [
          ...new Set(listValues(checker.getTypeOfSymbolAtLocation(parameter, declaration))),
        ]);
        const lists = domains.reduce(
          (partial, domain) => partial.flatMap((list) => domain.map((value) => [...list, value])),
          [[]],
        );
        for (const list of lists) actions.push({ name, args: list });
      }
    }
  }
  if (actions.length === 0) throw new Error("no actions");
  return { variables, actions, invariants };
};

export const bundleHarness = async (file, harness) => {
  const contents = `${
    readFileSync(file, "utf8") + RENDER
  }\nexport const __observe = () => __render([${harness.variables.join()}]);\n`;
  // Node gives an importer in a "type": "module" scope its own CommonJS interop, which esbuild copies for .mts.
  const entry = file.replace(/\.ts$/, ".observed.mts");
  writeFileSync(entry, contents);
  const result = await build({
    entryPoints: [entry],
    ignoreAnnotations: true,
    conditions: [],
    mainFields: ["main"],
    bundle: true,
    format: "iife",
    globalName: "__m",
    platform: "node",
    write: false,
    logLevel: "silent",
    metafile: true,
  });
  const text = result.outputFiles[0].text;
  return {
    text,
    inputs: Object.keys(result.metafile.inputs),
    create: new Function("require", `"use strict";\n${text}\nreturn __m;`).bind(
      undefined,
      process.getBuiltinModule,
    ),
  };
};

const ENGINE_ERRORS = [TypeError, RangeError, ReferenceError];
const thrownByProgram = new WeakSet();

export const watchErrors = () => {
  for (const kind of ENGINE_ERRORS)
    globalThis[kind.name] = new Proxy(kind, {
      construct: (target, args, newTarget) => {
        const error = Reflect.construct(target, args, newTarget);
        thrownByProgram.add(error);
        return error;
      },
      apply: (target, self, args) => {
        const error = Reflect.apply(target, self, args);
        thrownByProgram.add(error);
        return error;
      },
    });
};
export const isEngineError = (error) =>
  ENGINE_ERRORS.some((kind) => error instanceof kind) && !thrownByProgram.has(error);

export const callAction = (instance, action) => {
  try {
    instance[action.name](...action.args);
  } catch (error) {
    if (isEngineError(error)) throw error;
  }
};
const observe = (instance) => {
  try {
    return instance.__observe();
  } catch (error) {
    return `unprintable ${error}`;
  }
};

export const explore = (create, harness, maximumStates = 3000) => {
  const findBroken = (instance) => {
    for (const name of harness.invariants) {
      try {
        if (instance[name]() === false) return name;
      } catch {
        // HACK: an invariant that throws any error is broken
        return name;
      }
    }
  };
  const start = (path) => {
    const instance = create();
    for (const action of path) callAction(instance, action);
    return instance;
  };
  let calls = 0;
  let initial;
  try {
    initial = start([]);
  } catch (error) {
    return { verdict: "error", depth: 1, path: [], reason: String(error), states: 0, calls };
  }
  const first = findBroken(initial);
  if (first) return { verdict: "violation", depth: 1, path: [], reason: first, states: 1, calls };
  const seen = new Set([observe(start([]))]);
  let level = [[]];
  let depth = 1;
  let edges = 0;
  while (level.length > 0) {
    const next = [];
    for (const path of level) {
      const before = observe(start(path));
      for (const action of harness.actions) {
        const instance = start(path);
        calls += path.length + 1;
        try {
          callAction(instance, action);
        } catch (error) {
          return {
            verdict: "error",
            depth: depth + 1,
            path: [...path, action],
            reason: String(error),
            states: seen.size,
            calls,
          };
        }
        const after = observe(instance);
        if (after !== before) edges += 1;
        const broken = findBroken(instance);
        if (broken)
          return {
            verdict: "violation",
            depth: depth + 1,
            path: [...path, action],
            reason: broken,
            states: seen.size,
            calls,
          };
        if (seen.has(after)) continue;
        seen.add(after);
        if (seen.size > maximumStates)
          return { verdict: "unbounded", depth, path: [], reason: "", states: seen.size, calls };
        next.push([...path, action]);
      }
    }
    if (next.length > 0) depth += 1;
    level = next;
  }
  return { verdict: "pass", depth, path: [], reason: "", states: seen.size, edges, calls };
};

const BINARY = new Map([
  ["<", "<="],
  ["<=", "<"],
  [">", ">="],
  [">=", ">"],
  ["===", "!=="],
  ["!==", "==="],
  ["==", "!="],
  ["!=", "=="],
  ["+", "-"],
  ["-", "+"],
  ["*", "/"],
  ["/", "*"],
  ["%", "*"],
  ["&&", "||"],
  ["||", "&&"],
  ["??", "&&"],
  ["+=", "-="],
  ["-=", "+="],
]);

export const listMutants = (path, text) => {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS,
  );
  const mutants = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken;
      const replacement = BINARY.get(operator.getText(source));
      if (replacement)
        mutants.push([operator.getStart(source), operator.end, replacement, "operator"]);
    }
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken)
      mutants.push([node.getStart(source), node.operand.getStart(source), "!!", "negation"]);
    if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      const isIncrement = node.operator === ts.SyntaxKind.PlusPlusToken;
      const position = ts.isPrefixUnaryExpression(node) ? node.getStart(source) : node.end - 2;
      mutants.push([position, position + 2, isIncrement ? "--" : "++", "update"]);
    }
    if (node.kind === ts.SyntaxKind.TrueKeyword)
      mutants.push([node.getStart(source), node.end, "false", "literal"]);
    if (node.kind === ts.SyntaxKind.FalseKeyword)
      mutants.push([node.getStart(source), node.end, "true", "literal"]);
    if (ts.isNumericLiteral(node) && Number.isSafeInteger(Number(node.text)))
      mutants.push([node.getStart(source), node.end, String(Number(node.text) + 1), "literal"]);
    if (ts.isIfStatement(node))
      mutants.push([
        node.expression.getStart(source),
        node.expression.end,
        `!(${node.expression.getText(source)})`,
        "condition",
      ]);
    if (
      ts.isExpressionStatement(node) &&
      !ts.isStringLiteral(node.expression) &&
      node.parent.kind === ts.SyntaxKind.Block
    )
      mutants.push([node.getStart(source), node.end, ";", "deletion"]);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return mutants;
};

export const applyMutant = (text, mutant) =>
  text.slice(0, mutant[0]) + mutant[2] + text.slice(mutant[1]);

const MODULES = join(HARNESSES, "../../node_modules");

export const prepareDirectory = (directory, file, target) => {
  mkdirSync(join(directory, "node_modules"), { recursive: true });
  writeFileSync(
    join(directory, "package.json"),
    '{"private":true,"type":"module","imports":{"#fixed-host":"./fixed-host.ts"}}',
  );
  for (const name of [file, "fixed-host.ts"]) cpSync(join(HARNESSES, name), join(directory, name));
  const link = (from, name) => {
    const linkPath = join(directory, "node_modules", name);
    mkdirSync(dirname(linkPath), { recursive: true });
    try {
      symlinkSync(from, linkPath);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  };
  const listPackages = (root) =>
    readdirSync(root)
      .filter((name) => !name.startsWith("."))
      .flatMap((name) =>
        name.startsWith("@")
          ? readdirSync(join(root, name)).map((inner) => `${name}/${inner}`)
          : [name],
      );
  if (target) {
    const real = realpathSync(join(MODULES, target));
    cpSync(real, join(directory, "node_modules", target), { recursive: true });
    const siblings = target.startsWith("@") ? dirname(dirname(real)) : dirname(real);
    for (const name of listPackages(siblings))
      if (name !== target) link(realpathSync(join(siblings, name)), name);
  }
  for (const name of listPackages(MODULES))
    if (name !== target) link(realpathSync(join(MODULES, name)), name);
};
