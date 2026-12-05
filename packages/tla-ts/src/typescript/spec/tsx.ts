import type { LoadFnOutput, RegisterHooksOptions, ResolveFnOutput } from "node:module";
import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { containsModuleSyntax, getCommonJsErrorSource } from "../early-errors";
import type { ProgramSystem } from "../system";

type TsxApiName = "tsx/esm/api" | "tsx/cjs/api";

interface TsxApi {
  register: () => () => unknown;
}

export interface TsxModule {
  kind: "module" | "commonjs";
  text: string;
}

interface SourceMapping {
  line: number;
  column: number;
  sourceLine: number | undefined;
  sourceColumn: number | undefined;
}

export type SourcePositions =
  | { kind: "mapped"; mappings: readonly SourceMapping[] }
  | { kind: "unread" };

const PROBE_URL = "file:///tla-ts-tsx-probe.mjs";
const PROBE_REQUEST = "tla-ts:tsx-probe";

const BASE64_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VLQ_BASE_SHIFT = 5;
const VLQ_BASE_MASK = (1 << VLQ_BASE_SHIFT) - 1;
const VLQ_CONTINUATION_MASK = 1 << VLQ_BASE_SHIFT;

const SOURCE_MAP_COMMENT = /\/[*/][#@]\s*source(?:Mapping)?URL=/;
const INLINE_SOURCE_MAP = "\n//# sourceMappingURL=data:application/json;base64,";

const isTsxApi = (value: unknown): value is TsxApi =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "register") === "function";

const getTsxApi = (system: ProgramSystem, name: TsxApiName) => {
  const directory = system.getCurrentDirectory();
  const require = process.getBuiltinModule("node:module").createRequire(`${directory}/`);
  const found = (() => {
    try {
      return require.resolve(name);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "MODULE_NOT_FOUND") {
        throw error;
      }
      throw new TlaTypeScriptError(
        `tla-ts can't run a program as tsx runs it, as no tsx package resolves from ${directory}`,
      );
    }
  })();
  const api: unknown = require(found);
  if (!isTsxApi(api)) {
    throw new TlaTypeScriptError(
      `tla-ts can't run a program as tsx runs it, as ${found} exports no register`,
    );
  }
  return api;
};

export const runWithTsx = <Result>(system: ProgramSystem, name: TsxApiName, run: () => Result) => {
  const unregister = getTsxApi(system, name).register();
  try {
    return run();
  } finally {
    void unregister();
  }
};

const requireProbe = (path: string, hooks: RegisterHooksOptions) => {
  const module = process.getBuiltinModule("node:module");
  const registered = module.registerHooks(hooks);
  const require = module.createRequire(path);
  try {
    const probed: unknown = require(PROBE_URL);
    const probe: unknown =
      typeof probed === "object" && probed !== null ? Reflect.get(probed, "probe") : undefined;
    if (typeof probe === "function") probe();
  } finally {
    registered.deregister();
    require.cache[process.getBuiltinModule("node:url").fileURLToPath(PROBE_URL)] = undefined;
  }
};

const resolveProbe = (request: string, next: (request: string) => ResolveFnOutput) =>
  request === PROBE_URL ? { url: PROBE_URL, format: "module", shortCircuit: true } : next(request);

const getSource = (loaded: LoadFnOutput) =>
  typeof loaded.source === "string"
    ? loaded.source
    : loaded.source === undefined
      ? undefined
      : new TextDecoder().decode(loaded.source);

const PROBE_SOURCE = `export const probe = () => import.meta.resolve(${JSON.stringify(PROBE_REQUEST)});`;

const loadModule = (path: string, text: string) => {
  const url = process.getBuiltinModule("node:url").pathToFileURL(path).href;
  let resolved: ResolveFnOutput | undefined;
  let conditions: string[] = [];
  requireProbe(path, {
    resolve: (request, context, next) => {
      if (request !== PROBE_REQUEST) return resolveProbe(request, (inner) => next(inner, context));
      resolved = next(url, { ...context, parentURL: url });
      conditions = context.conditions;
      return { url: "data:,", shortCircuit: true };
    },
    load: (location, context, next) =>
      location === PROBE_URL
        ? { format: "module", source: PROBE_SOURCE, shortCircuit: true }
        : next(location, context),
  });
  const target = resolved;
  if (target === undefined)
    throw new TlaTypeScriptError(`tla-ts can't resolve ${path} as tsx does`);
  // Node's ES module loader detects the format that tsx leaves unset by the syntax of a .js file.
  const format =
    target.format ??
    (path.endsWith(".js") ? (containsModuleSyntax(path, text) ? "module" : "commonjs") : undefined);
  if (format === undefined) {
    throw new TlaTypeScriptError(`tla-ts can't tell the format that Node loads ${path} as`);
  }
  let loaded: LoadFnOutput | undefined;
  requireProbe(path, {
    resolve: (request, context, next) => resolveProbe(request, (inner) => next(inner, context)),
    load: (location, context, next) => {
      if (location !== PROBE_URL) return next(location, context);
      loaded = next(target.url, { format, conditions, importAttributes: {} });
      return { format: "module", source: "", shortCircuit: true };
    },
  });
  return loaded;
};

const getCompiledCode = (path: string, text: string) => {
  const module = process.getBuiltinModule("node:module");
  const fs = process.getBuiltinModule("node:fs");
  const readFileSync = fs.readFileSync;
  const compiled = new module.Module(path);
  let code: unknown;
  Reflect.set(compiled, "_compile", (compiledText: unknown) => {
    code = compiledText;
  });
  // HACK: tsx's CommonJS loader reads the text it compiles through node:fs, and takes it no other way.
  Reflect.set(fs, "readFileSync", (file: unknown, options: unknown) =>
    file === path && options === "utf8" ? text : Reflect.apply(readFileSync, fs, [file, options]),
  );
  try {
    Reflect.apply(Reflect.get(compiled, "load"), compiled, [path]);
  } finally {
    Reflect.set(fs, "readFileSync", readFileSync);
  }
  return code;
};

const compileWithTsx = <Result>(path: string, compile: () => Result) => {
  try {
    return compile();
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "TransformError") throw error;
    throw new TlaTypeScriptError(
      `tla-ts can't print the error that tsx's esbuild throws as it compiles ${path}`,
    );
  }
};

export const loadWithTsx = (file: string, text: string, system: ProgramSystem): TsxModule => {
  const path = system.realpath(system.resolvePath(file));
  const module = process.getBuiltinModule("node:module");
  const url = process.getBuiltinModule("node:url").pathToFileURL(path).href;
  // Node runs a hook registered earlier after those registered later, so tsx loads the text from this one.
  const provided = module.registerHooks({
    // Node's ES module loader gives tsx the URL that it read the file from.
    load: (location, context, next): LoadFnOutput & { responseURL?: string } => {
      if (location !== url) return next(location, context);
      return {
        responseURL: location,
        format: context.format,
        source: text,
        shortCircuit: true,
      };
    },
  });
  const loaded = (() => {
    try {
      return compileWithTsx(path, () =>
        runWithTsx(system, "tsx/esm/api", () => loadModule(path, text)),
      );
    } finally {
      provided.deregister();
    }
  })();
  const source = loaded === undefined ? undefined : getSource(loaded);
  if (loaded?.format === "module" && source !== undefined) return { kind: "module", text: source };
  if (loaded?.format !== "commonjs") {
    throw new TlaTypeScriptError(`tla-ts can't run ${path}, which tsx loads as ${loaded?.format}`);
  }
  const code = compileWithTsx(path, () =>
    runWithTsx(system, "tsx/cjs/api", () => getCompiledCode(path, text)),
  );
  if (code === text && !/\.[cm]?tsx?$/.test(path)) return { kind: "commonjs", text };
  if (typeof code !== "string" || code === text) {
    throw new TlaTypeScriptError(`tla-ts can't run ${path}, whose types tsx leaves Node to strip`);
  }
  // tsx's CommonJS loader makes this export of an ES module a module's exports, as Node does.
  if (code.includes('"module.exports"')) {
    throw new TlaTypeScriptError(
      `tla-ts can't run ${path}, of which tsx's CommonJS loader may export a "module.exports" export`,
    );
  }
  return { kind: "commonjs", text: code };
};

const decodeVlq = (mappings: string, start: number) => {
  let result = 0;
  let shift = 0;
  let index = start;
  let digit = 0;
  do {
    digit = BASE64_DIGITS.indexOf(mappings.charAt(index++));
    result += (digit & VLQ_BASE_MASK) << shift;
    shift += VLQ_BASE_SHIFT;
  } while (digit & VLQ_CONTINUATION_MASK);
  const isNegative = (result & 1) === 1;
  result >>>= 1;
  return { value: isNegative ? -result | (1 << 31) : result, end: index };
};

const isSeparator = (character: string) => character === "," || character === ";";

const parseMappings = (mappings: string): SourceMapping[] => {
  const parsed: SourceMapping[] = [];
  let index = 0;
  let line = 0;
  let column = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  while (true) {
    if (mappings.charAt(index) === ",") index++;
    else {
      while (mappings.charAt(index) === ";") {
        line++;
        column = 0;
        index++;
      }
      if (index >= mappings.length) break;
    }
    const columnDelta = decodeVlq(mappings, index);
    column += columnDelta.value;
    index = columnDelta.end;
    if (isSeparator(mappings.charAt(index))) {
      parsed.push({ line, column, sourceLine: undefined, sourceColumn: undefined });
      continue;
    }
    index = decodeVlq(mappings, index).end;
    const lineDelta = decodeVlq(mappings, index);
    sourceLine += lineDelta.value;
    const columnOffset = decodeVlq(mappings, lineDelta.end);
    sourceColumn += columnOffset.value;
    index = isSeparator(mappings.charAt(columnOffset.end))
      ? columnOffset.end
      : decodeVlq(mappings, columnOffset.end).end;
    parsed.push({ line, column, sourceLine, sourceColumn });
  }
  return parsed.sort((left, right) => left.line - right.line || left.column - right.column);
};

const decodeBase64 = (text: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(text), (character) => character.charCodeAt(0)));

export const getSourcePositions = (path: string, text: string): SourcePositions | undefined => {
  const start = text.lastIndexOf(INLINE_SOURCE_MAP);
  const map: unknown =
    start === -1
      ? undefined
      : JSON.parse(decodeBase64(text.slice(start + INLINE_SOURCE_MAP.length)));
  const sources: unknown =
    typeof map === "object" && map !== null ? Reflect.get(map, "sources") : undefined;
  const mappings: unknown =
    typeof map === "object" && map !== null ? Reflect.get(map, "mappings") : undefined;
  const isOwn =
    typeof map === "object" &&
    map !== null &&
    Reflect.get(map, "sourceRoot") === undefined &&
    Array.isArray(sources) &&
    sources.length === 1 &&
    sources[0] === path &&
    typeof mappings === "string" &&
    !SOURCE_MAP_COMMENT.test(text.slice(0, start));
  return isOwn
    ? { kind: "mapped", mappings: parseMappings(mappings) }
    : SOURCE_MAP_COMMENT.test(text)
      ? { kind: "unread" }
      : undefined;
};

export const findSourcePosition = (
  mappings: readonly SourceMapping[],
  line: number,
  column: number,
) => {
  let first = 0;
  let count = mappings.length;
  while (count > 1) {
    const step = count >> 1;
    const middle = first + step;
    if (
      line < mappings[middle].line ||
      (line === mappings[middle].line && column < mappings[middle].column)
    ) {
      count = step;
    } else {
      first = middle;
      count -= step;
    }
  }
  const entry = mappings.at(first);
  return entry === undefined ||
    (first === 0 && (line < entry.line || (line === entry.line && column < entry.column)))
    ? undefined
    : entry;
};

export const getTsxBindings = (path: string, code: string) => {
  const sourceFile = ts.createSourceFile(
    path,
    code,
    ts.ScriptTarget.ESNext,
    false,
    ts.ScriptKind.JS,
  );
  const statements = sourceFile.statements.flatMap((statement) => {
    const call =
      ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression)
        ? statement.expression.expression
        : undefined;
    const arrow =
      call !== undefined && ts.isParenthesizedExpression(call) ? call.expression : undefined;
    return arrow !== undefined && ts.isArrowFunction(arrow) && ts.isBlock(arrow.body)
      ? arrow.body.statements
      : [];
  });
  return new Set(
    statements.flatMap((statement) =>
      ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.flatMap((declaration) =>
            ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
          )
        : (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
            statement.name !== undefined
          ? [statement.name.text]
          : [],
    ),
  );
};

export const getTsxSyntaxError = (fileName: string, path: string, code: string) => {
  const source = getCommonJsErrorSource(path, code) ?? "";
  const line = /^.*:(\d+)\n/.exec(source)?.[1];
  return `tla-ts can't print the SyntaxError that Node throws${line === undefined ? "" : ` at line ${line}`} of the code that tsx compiles ${fileName} to: ${source.slice(source.lastIndexOf("\n") + 1).replace(/^SyntaxError: /, "")}`;
};
