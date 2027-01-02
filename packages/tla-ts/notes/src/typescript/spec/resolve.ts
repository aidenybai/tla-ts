import ts from "@typescript/typescript6";
import { isImportSuggested, isMissingRequire, TlaTypeScriptError } from "../../errors";
import { containsModuleSyntax } from "../early-errors";
import { isNodeModule, loadAsDirectory, loadRequired } from "../common-js";
import {
  getNativePath,
  getParentDirectory,
  getPathRoot,
  getSlashPath,
  isRootDirectory,
  joinPath,
  pathToFileURL,
} from "../../paths";
import { isError, isErrorNamed, isErrorPrototype } from "../../realm-checks";
import {
  getProject,
  getProjectOptions,
  getRunSourceFile,
  getTypedFile,
  hasCheckedImport,
} from "../program";
import { getHostSystem, type ProgramSystem } from "../system";
import { getThrowSites, type RethrowLocations, type ThrowSites } from "./node-library";
import { stripTypes } from "./strip-types";

const IS_REQUIRE = true;
const IS_HINT = true;

// The options that a program's modules resolve by where no project holds its entry: Node's.
const NODE_OPTIONS: ts.CompilerOptions = {
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
};

const EXTENSIONLESS_RESOLUTIONS = new Set<ts.ModuleResolutionKind | undefined>([
  ts.ModuleResolutionKind.Bundler,
  ts.ModuleResolutionKind.Node10,
]);

const BUNDLER_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];

const RESOLVE_REQUEST = "tla-ts:resolve";

// The codes of the errors that Node's resolution throws where it finds no file for a specifier.
const RESOLUTION_ERRORS = new Set([
  "MODULE_NOT_FOUND",
  "ERR_MODULE_NOT_FOUND",
  "ERR_PACKAGE_PATH_NOT_EXPORTED",
  "ERR_PACKAGE_IMPORT_NOT_DEFINED",
  "ERR_UNSUPPORTED_DIR_IMPORT",
  "ERR_INVALID_MODULE_SPECIFIER",
  "ERR_INVALID_PACKAGE_CONFIG",
  "ERR_INVALID_PACKAGE_TARGET",
  "ERR_UNSUPPORTED_RESOLVE_REQUEST",
]);

const DETERMINED_ERRORS = new Set([
  "ERR_MODULE_NOT_FOUND",
  "ERR_UNSUPPORTED_DIR_IMPORT",
  "ERR_PACKAGE_PATH_NOT_EXPORTED",
  "ERR_INVALID_MODULE_SPECIFIER",
]);

export interface ResolutionFailure {
  name: string;
  code: string;
  message: string;
  url: string | undefined;
  stderr: string | undefined;
}

// Node's module, where Node runs this process, whose resolution the code that runs takes.
const getNodeModule = () => {
  if (globalThis.process?.versions?.bun !== undefined) return undefined;
  const module = globalThis.process?.getBuiltinModule?.("node:module");
  if (module === undefined) return undefined;
  // Jest gives a class that extends Node's, with a createRequire that loads through Jest and a registerHooks that throws.
  const base: typeof module = Object.getPrototypeOf(module);
  return "registerHooks" in base ? base : module;
};

const resolveImport = (
  module: NonNullable<ReturnType<typeof getNodeModule>>,
  specifier: string,
  containingFile: string,
) => {
  const url = process.getBuiltinModule("node:url");
  const resolver = url.pathToFileURL("/tla-ts-resolve.mjs").href;
  const resolved: { url?: string; error?: unknown } = {};
  const hooks = module.registerHooks({
    resolve: (request, context, next) => {
      if (request === resolver) return { url: resolver, format: "module", shortCircuit: true };
      if (request !== RESOLVE_REQUEST) return next(request, context);
      try {
        resolved.url = next(specifier, {
          ...context,
          parentURL: url.pathToFileURL(containingFile).href,
        }).url;
      } catch (error) {
        resolved.error = error;
      }
      return { url: "data:,", shortCircuit: true };
    },
    load: (location, context, next) =>
      location === resolver
        ? {
            format: "module",
            source: `export const resolve = () => import.meta.resolve(${JSON.stringify(RESOLVE_REQUEST)});`,
            shortCircuit: true,
          }
        : next(location, context),
  });
  const require = module.createRequire(containingFile);
  try {
    require(resolver).resolve();
  } finally {
    hooks.deregister();
    require.cache[url.fileURLToPath(resolver)] = undefined;
  }
  if (resolved.error !== undefined) throw resolved.error;
  return resolved.url;
};

const getFolded = (name: string) => name.normalize("NFC").toUpperCase().toLowerCase();

const isCaseDependent = (path: string): boolean => {
  let current = path;
  for (;;) {
    const fs = process.getBuiltinModule("node:fs");
    const nodePath = process.getBuiltinModule("node:path");
    const parent = nodePath.dirname(current);
    if (parent === current || fs.existsSync(current)) return false;
    if (!fs.existsSync(parent)) {
      current = parent;
      continue;
    }
    const name = getFolded(nodePath.basename(current));
    return (
      fs.statSync(parent).isDirectory() &&
      fs.readdirSync(parent).some((entry) => getFolded(entry) === name)
    );
  }
};

const isRequireCaseDependent = (path: string) => {
  const fs = process.getBuiltinModule("node:fs");
  const nodePath = process.getBuiltinModule("node:path");
  const parent = nodePath.dirname(path);
  const base = nodePath.basename(path);
  if (fs.existsSync(path)) return true;
  if (!fs.existsSync(parent)) return isCaseDependent(parent);
  return (
    fs.statSync(parent).isDirectory() &&
    fs
      .readdirSync(parent)
      .some(
        (entry) =>
          getFolded(entry).startsWith(getFolded(base)) &&
          !(
            entry.startsWith(base) &&
            entry.slice(base.length) === entry.slice(base.length).toLowerCase()
          ),
      )
  );
};

const isRequireNotFound = (error: Error, specifier: string, containingFile: string) =>
  isErrorPrototype(Object.getPrototypeOf(error), "Error") &&
  Reflect.ownKeys(error).map(String).join() === "stack,message,code,requireStack" &&
  isMissingRequire(error, specifier, containingFile) &&
  !(/^(?:\.\.?(?:\/|$)|\/)/.test(specifier)
    ? isRequireCaseDependent(
        process.getBuiltinModule("node:path").resolve(containingFile, "..", specifier),
      )
    : isCaseDependentFailure(specifier, containingFile, undefined));

const getAncestors = (directory: string): string[] =>
  isRootDirectory(directory)
    ? [directory]
    : [directory, ...getAncestors(getParentDirectory(directory))];

const isCaseDependentFailure = (specifier: string, containingFile: string, url: unknown) => {
  const nodePath = process.getBuiltinModule("node:path");
  const name = /^(?:@[^/]*\/)?[^/]*/.exec(specifier)?.[0] ?? "";
  const directories = getAncestors(getParentDirectory(getSlashPath(containingFile)));
  const isPackage = !/^(?:\.\.?(?:\/|$)|\/|[A-Za-z][A-Za-z\d+.-]*:)/.test(specifier);
  return [
    ...(typeof url === "string" && url.startsWith("file:")
      ? [process.getBuiltinModule("node:url").fileURLToPath(url)]
      : []),
    ...(isPackage
      ? directories.flatMap((directory) => [
          nodePath.join(directory, "package.json"),
          nodePath.join(directory, "node_modules", name),
        ])
      : []),
  ].some(isCaseDependent);
};

export const getNodeSources = () => {
  const binding: unknown = Reflect.get(process, "binding");
  return Object(typeof binding === "function" ? binding.call(process, "natives") : undefined);
};

const getNodeCode = (id: string) => {
  const code: unknown = Reflect.get(getNodeSources(), id);
  return typeof code === "string" ? code : undefined;
};

const getNodeLocation = (id: string, number: number, column: number) => {
  const line = getNodeCode(id)?.split("\n")[number - 1];
  return line === undefined || column > line.length + 1
    ? undefined
    : `node:${id}:${number}\n${line}\n${line.slice(0, column - 1).replace(/[^\t]/g, " ")}^`;
};

export const getCallPosition = (code: string, beforeCall: RegExp) => {
  const calls = [...code.matchAll(beforeCall)];
  if (calls.length !== 1) return undefined;
  const lines = code.slice(0, calls[0].index + calls[0][0].length).split("\n");
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
};

const getCallLocation = (id: string, beforeCall: RegExp) => {
  const position = getCallPosition(getNodeCode(id) ?? "", beforeCall);
  return position === undefined ? undefined : getNodeLocation(id, position.line, position.column);
};

const getEntryRethrow = () =>
  getCallLocation("internal/modules/run_main", /^ *(?=triggerUncaughtException\()/gm);

const readRethrowLocations = (): RethrowLocations => {
  const asyncModule = getEntryRethrow();
  return {
    module:
      getCallLocation(
        "internal/modules/esm/module_job",
        /return this\.module\.(?=evaluateSync\(\);)/g,
      ) ?? asyncModule,
    asyncModule,
    rejection: getCallLocation(
      "internal/process/promises",
      /^ {4,}(?=triggerUncaughtException\(err, true)/gm,
    ),
    rejectedPrimitive: getCallLocation(
      "internal/process/promises",
      /^ *(?=new UnhandledPromiseRejection\(reason\);)/gm,
    ),
  };
};

export const getRethrowLocations = (system: ProgramSystem): RethrowLocations =>
  getThrowSites(system)?.rethrows ?? readRethrowLocations();

const getThrowSource = (error: Error) => {
  if (isImportSuggested(error)) return getEntryRethrow();
  const frame = /(?:^|\()node:(internal\/[^:()]+):(\d+):(\d+)\)?$/.exec(
    /\n {4}at ([^\n]*)/.exec(error.stack ?? "")?.[1] ?? "",
  );
  return frame === null ? undefined : getNodeLocation(frame[1], Number(frame[2]), Number(frame[3]));
};

const getRethrowSource = () => {
  const id = "internal/modules/esm/resolve";
  const code = getNodeCode(id) ?? "";
  const start = code.indexOf("\nfunction defaultResolve(");
  const rethrow = start === -1 ? null : /^( *)throw error;$/m.exec(code.slice(start));
  return rethrow === null
    ? undefined
    : getNodeLocation(
        id,
        code.slice(0, start + rethrow.index).split("\n").length,
        rethrow[1].length + 1,
      );
};

const parseNodeOptionsEnvVar = (nodeOptions: string) => {
  const envArgv: string[] = [];
  let isInString = false;
  let shouldStartArgument = true;
  for (let index = 0; index < nodeOptions.length; index++) {
    let character = nodeOptions[index];
    if (character === "\\" && isInString) {
      character = nodeOptions[++index];
    } else if (character === " " && !isInString) {
      shouldStartArgument = true;
      continue;
    } else if (character === '"') {
      isInString = !isInString;
      continue;
    }
    if (shouldStartArgument) {
      envArgv.push(character);
      shouldStartArgument = false;
    } else {
      envArgv[envArgv.length - 1] += character;
    }
  }
  return envArgv;
};

const hasNodeArgument = (name: RegExp) =>
  [...process.execArgv, ...parseNodeOptionsEnvVar(process.env.NODE_OPTIONS ?? "")].some(
    (argument) => name.test(argument),
  );

export const hasConfigFile = () =>
  hasNodeArgument(
    /^--(?:config-file|experimental-config-file|experimental-default-config-file)(?:=|$)/,
  );

export const hasPreloads = () => hasNodeArgument(/^--(?:import|experimental-loader|loader)(?:=|$)/);

// Node runs the entry through its async loader once a flag preloads a module or loader, and reports the first throw there.
const isThrowReported = () => (hasConfigFile() ? undefined : hasPreloads());

const isNodeErrorShape = (error: Error) => {
  const prototype: unknown = Object.getPrototypeOf(error);
  const base: unknown = typeof prototype === "object" ? Object.getPrototypeOf(prototype) : null;
  return (
    ["stack,code,message", "stack,code,url,message"].includes(
      Reflect.ownKeys(error).map(String).join(),
    ) &&
    typeof prototype === "object" &&
    prototype !== null &&
    Reflect.ownKeys(prototype).map(String).join() === "constructor,toString,Symbol(kIsNodeError)" &&
    ["Error", "TypeError"].includes(error.name) &&
    isErrorPrototype(base, error.name)
  );
};

const getFailure = (error: Error, code: string, isLinkedSync: boolean): ResolutionFailure => {
  const util = process.getBuiltinModule("node:util");
  const isThrown = isLinkedSync ? isThrowReported() : true;
  const source =
    isThrown === undefined ? undefined : isThrown ? getThrowSource(error) : getRethrowSource();
  const inspected = util.inspect(error, {
    colors: false,
    customInspect: false,
    depth: Math.max(util.inspect.defaultOptions.depth ?? 2, 5),
  });
  const url: unknown = Reflect.get(error, "url");
  return {
    name: error.name,
    code,
    message: error.message,
    url: typeof url === "string" ? url : undefined,
    stderr:
      source === undefined
        ? undefined
        : `${source}\n\n${`${inspected}\n`.replace(/(?:\n {4}at [^\n]*?)+( \{)?(?=\n)/g, "$1").slice(0, -1)}`,
  };
};

// Where Node throws each error of its resolution, which the build records for Bun.
export const recordThrowSites = (): ThrowSites => {
  const module = process.getBuiltinModule("node:module");
  const fileSystem = process.getBuiltinModule("node:fs");
  const nodePath = process.getBuiltinModule("node:path");
  const directory = fileSystem.mkdtempSync(
    nodePath.join(process.getBuiltinModule("node:os").tmpdir(), "tla-ts-resolve-"),
  );
  const inner = fileSystem.mkdtempSync(nodePath.join(directory, "directory-"));
  const closed = nodePath.join(directory, "node_modules/closed");
  fileSystem.mkdirSync(closed, { recursive: true });
  fileSystem.writeFileSync(nodePath.join(closed, "package.json"), '{ "exports": {} }');
  const getSite = (specifier: string) => {
    try {
      resolveImport(module, specifier, nodePath.join(directory, "entry.mjs"));
      return undefined;
    } catch (error) {
      return isError(error) ? getThrowSource(error) : undefined;
    }
  };
  try {
    return {
      package: getSite("tla-ts-absent-package"),
      module: getSite("./absent.mjs"),
      directory: getSite(`./${nodePath.basename(inner)}`),
      exports: getSite("closed"),
      name: getSite("@closed"),
      importName: getSite("#"),
      separator: getSite("./closed%2Fentry.mjs"),
      hint: getThrowSource(new Error("\nDid you mean to import it?")),
      rethrow: getRethrowSource(),
      rethrows: readRethrowLocations(),
    };
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
};

const resolveWithNode = (
  module: NonNullable<ReturnType<typeof getNodeModule>>,
  specifier: string,
  importer: string,
  isRequire: boolean,
  isLinkedSync: boolean,
) => {
  const url = process.getBuiltinModule("node:url");
  const containingFile = getNativePath(importer);
  try {
    if (isRequire) {
      const found = module.createRequire(containingFile).resolve(specifier);
      return {
        file: process.getBuiltinModule("node:path").isAbsolute(found)
          ? getSlashPath(found)
          : undefined,
        isMissing: false,
        failure: undefined,
      };
    }
    const found = resolveImport(module, specifier, containingFile);
    return {
      file:
        found?.startsWith("file:") === true ? getSlashPath(url.fileURLToPath(found)) : undefined,
      isMissing: false,
      failure: undefined,
    };
  } catch (error) {
    if (!isError(error) || !("code" in error) || !RESOLUTION_ERRORS.has(String(error.code))) {
      throw error;
    }
    const code = String(error.code);
    return {
      file: undefined,
      isMissing: true,
      failure: isRequire
        ? isRequireNotFound(error, specifier, containingFile)
          ? {
              name: "Error",
              code,
              message: `Cannot find module '${specifier}'`,
              url: undefined,
              stderr: undefined,
            }
          : undefined
        : DETERMINED_ERRORS.has(code) &&
            isNodeErrorShape(error) &&
            !isCaseDependentFailure(specifier, containingFile, Reflect.get(error, "url"))
          ? getFailure(error, code, isLinkedSync)
          : undefined,
    };
  }
};

const IMPORT_CONDITIONS = new Set(["node", "import", "module-sync", "node-addons"]);
const REQUIRE_CONDITIONS = new Set(["require", "node", "node-addons", "module-sync"]);

const PACKAGE_SPECIFIER =
  /^(@[^./\\%][^/\\%]*\/[^/\\%]+|@\/[^/\\%]+|[^./\\%@#][^/\\%]*)(\/[^\\%]*)?$/;

const HOST_PACKAGE_SPECIFIER = /^(@[^/%\\]*\/[^/%\\]*|[^@./%\\][^/%\\]*)(\/.*)?$/s;

const getPackageParts = (specifier: string, system: ProgramSystem) =>
  URL.canParse(specifier)
    ? null
    : (system.isHost ? HOST_PACKAGE_SPECIFIER : PACKAGE_SPECIFIER).exec(specifier);

interface PackageConfig {
  name: string | undefined;
  exports: unknown;
  imports: unknown;
}

// The stop at a package.json that tla-ts can't read as Node does.
const getPackageStop = (literal: ts.StringLiteralLike, directory: string, reason: string) =>
  new TlaTypeScriptError(
    `tla-ts can't resolve ${literal.text} without Node, as ${directory}/package.json ${reason}`,
    literal,
  );

const readPackage = (
  system: ProgramSystem,
  directory: string,
  literal: ts.StringLiteralLike,
): PackageConfig | undefined => {
  const text = system.readFile(`${directory}/package.json`);
  if (text === undefined) return undefined;
  const parsed = parseJson(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw getPackageStop(literal, directory, "isn't a JSON object");
  }
  const fields = new Map(Object.entries(parsed));
  if (["name", "type"].some((key) => fields.has(key) && typeof fields.get(key) !== "string")) {
    throw getPackageStop(literal, directory, "has a name or a type that isn't a string");
  }
  const getMap = (key: string) => {
    const value = fields.get(key);
    if (typeof value === "string" && /^[[{]/.test(value)) {
      throw getPackageStop(literal, directory, `has ${key} of a string that Node parses as JSON`);
    }
    return typeof value === "string" || (typeof value === "object" && value !== null)
      ? value
      : undefined;
  };
  const name = fields.get("name");
  return {
    name: typeof name === "string" ? name : undefined,
    exports: getMap("exports"),
    imports: getMap("imports"),
  };
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!isErrorNamed(error, "SyntaxError")) throw error;
    return undefined;
  }
};

interface SpecifierError {
  name: "Error" | "TypeError";
  code: string;
  message: string;
  site: "exports" | "name" | "importName" | "separator";
}

const getSpecifierError = (
  specifier: string,
  reason: string,
  containingFile: string,
  site: "name" | "importName" | "separator",
): SpecifierError => ({
  name: "TypeError",
  code: "ERR_INVALID_MODULE_SPECIFIER",
  message: `Invalid module "${specifier}" ${reason} imported from ${getNativePath(containingFile)}`,
  site,
});

const getSeparatorError = (path: string, containingFile: string) =>
  getSpecifierError(
    path,
    'must not include encoded "/" or "\\" characters',
    containingFile,
    "separator",
  );

const getExportsError = (
  directory: string,
  subpath: string,
  containingFile: string,
): SpecifierError => {
  const manifest = getNativePath(`${directory}/package.json`);
  return {
    name: "Error",
    code: "ERR_PACKAGE_PATH_NOT_EXPORTED",
    message: `${subpath === "." ? `No "exports" main defined in ${manifest}` : `Package subpath '${subpath}' is not defined by "exports" in ${manifest}`} imported from ${getNativePath(containingFile)}`,
    site: "exports",
  };
};

type Failure = "invalid-target" | "failure";

interface ImportedPackage {
  target: string;
  specifier: string;
}

type Target = URL | ImportedPackage | Failure | null | undefined;

// Node rejects a . or .. or node_modules segment, but only warns of an empty one.
const INVALID_SEGMENT =
  /(^|\\|\/)((\.|%2e)(\.|%2e)?|(n|%6e|%4e)(o|%6f|%4f)(d|%64|%44)(e|%65|%45)(_|%5f)(m|%6d|%4d)(o|%6f|%4f)(d|%64|%44)(u|%75|%55)(l|%6c|%4c)(e|%65|%45)(s|%73|%53))(\\|\/|$)/i;

const resolveTarget = (
  packageUrl: URL,
  target: unknown,
  subpath: string,
  conditions: ReadonlySet<string>,
  isImports: boolean,
  getStop: (reason: string) => TlaTypeScriptError,
): Target => {
  if (typeof target === "string") {
    if (!target.startsWith("./")) {
      if (
        isImports &&
        !target.startsWith("/") &&
        !target.startsWith("../") &&
        !URL.canParse(target)
      ) {
        return { target, specifier: target.replaceAll("*", () => subpath) };
      }
      return "invalid-target";
    }
    if (INVALID_SEGMENT.test(target.slice(2))) return "invalid-target";
    const resolved = new URL(target, packageUrl);
    if (!resolved.pathname.startsWith(new URL(".", packageUrl).pathname)) return "invalid-target";
    if (subpath === "") return resolved;
    if (INVALID_SEGMENT.test(subpath)) return "failure";
    const replaced = URL.parse(resolved.href.replaceAll("*", () => subpath));
    if (replaced === null) throw getStop(`maps the subpath ${subpath} to no URL`);
    return replaced;
  }
  if (Array.isArray(target)) {
    const resolveFirst = (givenIndex: number, givenLast: Failure | null | undefined): Target => {
      let index = givenIndex;
      let last = givenLast;
      for (;;) {
        if (index === target.length) return last;
        const found = resolveTarget(
          packageUrl,
          target[index],
          subpath,
          conditions,
          isImports,
          getStop,
        );
        if (found === undefined) {
          index = index + 1;
          continue;
        }
        if (found === null || found === "invalid-target") {
          index = index + 1;
          last = found;
          continue;
        }
        return found;
      }
    };
    return target.length === 0 ? null : resolveFirst(0, undefined);
  }
  if (typeof target === "object" && target !== null) {
    const keys = Object.getOwnPropertyNames(target);
    if (
      keys.some((key) => `${Number(key)}` === key && Number(key) >= 0 && Number(key) < 2 ** 32 - 1)
    ) {
      return "failure";
    }
    for (const key of keys) {
      if (key !== "default" && !conditions.has(key)) continue;
      const found = resolveTarget(
        packageUrl,
        Reflect.get(target, key),
        subpath,
        conditions,
        isImports,
        getStop,
      );
      if (found !== undefined) return found;
    }
    return undefined;
  }
  return target === null ? null : "invalid-target";
};

const comparePatternKeys = (left: string, right: string) => {
  const aIndex = left.indexOf("*");
  const bIndex = right.indexOf("*");
  const aBase = aIndex === -1 ? left.length : aIndex + 1;
  const bBase = bIndex === -1 ? right.length : bIndex + 1;
  return aBase !== bBase
    ? Math.sign(bBase - aBase)
    : aIndex === -1
      ? 1
      : bIndex === -1
        ? -1
        : Math.sign(right.length - left.length);
};

const resolveMap = (
  packageUrl: URL,
  map: object,
  request: string,
  conditions: ReadonlySet<string>,
  isImports: boolean,
  getStop: (reason: string) => TlaTypeScriptError,
) => {
  if (Object.hasOwn(map, request) && !request.includes("*") && !request.endsWith("/")) {
    return resolveTarget(packageUrl, Reflect.get(map, request), "", conditions, isImports, getStop);
  }
  const best = Object.getOwnPropertyNames(map).reduce<{ key: string; subpath: string } | undefined>(
    (found, key) => {
      const index = key.indexOf("*");
      const trailer = key.slice(index + 1);
      return index !== -1 &&
        request.startsWith(key.slice(0, index)) &&
        request.length >= key.length &&
        request.endsWith(trailer) &&
        comparePatternKeys(found?.key ?? "", key) === 1 &&
        key.lastIndexOf("*") === index
        ? { key, subpath: request.slice(index, request.length - trailer.length) }
        : found;
    },
    undefined,
  );
  return best === undefined
    ? undefined
    : resolveTarget(
        packageUrl,
        Reflect.get(map, best.key),
        best.subpath,
        conditions,
        isImports,
        getStop,
      );
};

const resolvePackageMap = (
  system: ProgramSystem,
  directory: string,
  request: string,
  config: PackageConfig,
  conditions: ReadonlySet<string>,
  options: { isImports: boolean },
  literal: ts.StringLiteralLike,
  containingFile: string,
) => {
  const getStop = (reason: string) => getPackageStop(literal, directory, reason);
  const packageUrl = new URL(
    `file://${encodeURI(`${directory.startsWith("/") ? "" : "/"}${directory}/package.json`).replace(/[?#]/g, (mark) => encodeURIComponent(mark))}`,
  );
  const exports = config.exports;
  const keys =
    typeof exports === "object" && exports !== null && !Array.isArray(exports)
      ? Object.getOwnPropertyNames(exports)
      : undefined;
  const isCondition = (key: string) => key === "" || !key.startsWith(".");
  const isSugar = keys === undefined || (keys.length > 0 && isCondition(keys[0]));
  const map = options.isImports ? config.imports : isSugar ? { ".": exports } : exports;
  const isFailed = options.isImports
    ? request === "#" || request.endsWith("/")
    : keys?.some((key) => isCondition(key) !== isSugar) === true;
  const found =
    isFailed || typeof map !== "object" || map === null || Array.isArray(map)
      ? undefined
      : resolveMap(packageUrl, map, request, conditions, options.isImports, getStop);
  if (!options.isImports && !isFailed && (found === undefined || found === null))
    return { error: getExportsError(directory, request, containingFile) };
  if (typeof found !== "object" || found === null) return undefined;
  if (!(found instanceof URL)) return found;
  if (found.search !== "" || found.hash !== "")
    throw getStop(`maps ${request} to a URL with a query or a fragment`);
  if (/%2F|%5C/i.test(found.pathname)) return { encodedPath: found.pathname };
  const path = decodeURIComponent(found.pathname).slice(directory.startsWith("/") ? 0 : 1);
  return system.fileExists(path) ? system.realpath(path) : { missingPath: path };
};

interface PackageResolution {
  file: string | undefined;
  isMissing: boolean;
  // Whether no directory that Node looks in holds the package.
  isAbsent?: boolean;
  // The path of the file that Node looks for and doesn't find.
  missingPath?: string;
  // The path with an encoded separator, which Node doesn't look for.
  encodedPath?: string;
  // What Node throws at a specifier that it doesn't look for.
  error?: SpecifierError;
  absentPackage?: { name: string; importer: string };
}

const isInvalidPackageName = (specifier: string) => {
  const name = /^(?:@[^/]*\/)?[^/]*/.exec(specifier)?.[0] ?? "";
  return /^\.|%|\\/.test(name) || (name.startsWith("@") && !name.includes("/"));
};

const resolveUrl = (system: ProgramSystem, url: URL, containingFile: string): PackageResolution => {
  if (/%2F|%5C/i.test(url.pathname)) {
    return {
      file: undefined,
      isMissing: true,
      encodedPath: url.pathname,
    };
  }
  const path = decodeURIComponent(url.pathname).slice(getPathRoot(containingFile) === "/" ? 0 : 1);
  return system.fileExists(path)
    ? { file: system.realpath(path), isMissing: false }
    : { file: undefined, isMissing: true, missingPath: path };
};

const resolvePackage = (
  system: ProgramSystem,
  literal: ts.StringLiteralLike,
  containingFile: string,
  isRequire: boolean,
  imported?: string,
  isHint = false,
): PackageResolution => {
  const specifier = imported ?? literal.text;
  if (isNodeModule(specifier)) return { file: undefined, isMissing: false };
  const conditions = isRequire ? REQUIRE_CONDITIONS : IMPORT_CONDITIONS;
  const segments = system.resolvePath(containingFile).split("/").slice(0, -1);
  const directories = segments.map((_segment, index) =>
    segments.slice(0, segments.length - index).join("/"),
  );
  // Node's require stops its search for a file's own package.json short of the root.
  const boundary = directories.findIndex((directory) => directory.endsWith("/node_modules"));
  const scope = directories
    .slice(0, boundary === -1 ? undefined : boundary)
    .find(
      (directory) =>
        (!isRequire || directory !== "") && system.fileExists(`${directory}/package.json`),
    );
  const own = scope === undefined || isHint ? undefined : readPackage(system, scope, literal);
  if (
    imported === undefined &&
    specifier.startsWith("#") &&
    (!isRequire || own?.imports !== undefined)
  ) {
    if (specifier === "#" || specifier.endsWith("/")) {
      return {
        file: undefined,
        isMissing: true,
        error: getSpecifierError(
          specifier,
          "is not a valid internal imports specifier name",
          containingFile,
          "importName",
        ),
      };
    }
    const file =
      scope === undefined || own === undefined
        ? undefined
        : resolvePackageMap(
            system,
            scope,
            specifier,
            own,
            conditions,
            { isImports: true },
            literal,
            containingFile,
          );
    if (typeof file !== "object") return { file, isMissing: file === undefined };
    if ("error" in file) return { file: undefined, isMissing: true, error: file.error };
    if ("encodedPath" in file)
      return { file: undefined, isMissing: true, encodedPath: file.encodedPath };
    if ("missingPath" in file)
      return { file: undefined, isMissing: true, missingPath: file.missingPath };
    if (!system.isHost) {
      throw getPackageStop(
        literal,
        scope ?? "",
        `imports ${JSON.stringify(file.target)}, another package`,
      );
    }
    // oxlint-disable-next-line tla-ts/no-chain-recursion -- an import that a package maps leads to one other package
    return resolvePackage(system, literal, `${scope}/package.json`, isRequire, file.specifier);
  }
  const parts = getPackageParts(specifier, system);
  if (parts === null) {
    if (system.isHost) {
      const isMissing = !URL.canParse(specifier);
      return {
        file: undefined,
        isMissing,
        error:
          isMissing && isInvalidPackageName(specifier)
            ? getSpecifierError(specifier, "is not a valid package name", containingFile, "name")
            : undefined,
      };
    }
    throw new TlaTypeScriptError(`tla-ts can't resolve ${specifier} without Node`, literal);
  }
  const name = parts[1];
  const subpath = `.${parts[2] ?? ""}`;
  const resolveIn = (directory: string, config: PackageConfig | undefined) => {
    if (config?.exports === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't resolve ${specifier} without Node, as ${directory} has no exports`,
        literal,
      );
    }
    const file = resolvePackageMap(
      system,
      directory,
      subpath,
      config,
      conditions,
      { isImports: false },
      literal,
      containingFile,
    );
    return typeof file === "object"
      ? {
          file: undefined,
          isMissing: true,
          missingPath: "missingPath" in file ? file.missingPath : undefined,
          encodedPath: "encodedPath" in file ? file.encodedPath : undefined,
          error: "error" in file ? file.error : undefined,
        }
      : { file, isMissing: file === undefined };
  };
  if (
    scope !== undefined &&
    own?.name !== undefined &&
    (specifier === own.name || specifier.startsWith(`${own.name}/`)) &&
    own.exports !== undefined
  ) {
    if (own.name !== name) {
      throw new TlaTypeScriptError(
        `tla-ts can't resolve ${specifier} without Node, as its own package's name is ${own.name}`,
        literal,
      );
    }
    return resolveIn(scope, own);
  }
  for (const directory of directories) {
    if (isRequire && directory.endsWith("/node_modules")) continue;
    const modules = `${directory}/node_modules`;
    const found = `${modules}/${name}`;
    const config = system.directoryExists(found) ? readPackage(system, found, literal) : undefined;
    if (system.isHost && config?.exports === undefined) {
      const path = `${modules}/${specifier}`;
      if (!isRequire && !system.directoryExists(found)) continue;
      if (!isRequire && subpath !== ".") {
        return resolveUrl(
          system,
          new URL(subpath, pathToFileURL(`${found}/package.json`)),
          containingFile,
        );
      }
      const file = isRequire ? loadRequired(system, path) : loadAsDirectory(system, found);
      if (file !== undefined) return { file: system.realpath(file), isMissing: false };
      if (isRequire) continue;
      return { file: undefined, isMissing: true };
    }
    // Node's import takes the first package's directory, and its require the first with exports.
    if (
      system.directoryExists(found) ||
      (isRequire &&
        ["", ".js", ".json", ".node", ".ts", ".cts", ".mts"].some((extension) =>
          system.fileExists(`${modules}/${specifier}${extension}`),
        ))
    ) {
      return resolveIn(found, config);
    }
  }
  return {
    file: undefined,
    isMissing: !isRequire || system.isHost,
    isAbsent: true,
    absentPackage: { name, importer: containingFile },
  };
};

// Node's require also looks in NODE_PATH and in these directories of the home directory.
const hasGlobalModules = (system: ProgramSystem) =>
  Boolean(system.getEnvironmentVariable("NODE_PATH")) ||
  [".node_modules", ".node_libraries"].some((name) =>
    system.directoryExists(`${system.getEnvironmentVariable("HOME") ?? ""}/${name}`),
  );

const PATH_SPECIFIER = /^(?:\.\.?(?:\/|$)|\/|file:)/;

const resolvePath = (
  system: ProgramSystem,
  specifier: string,
  containingFile: string,
  isRequire: boolean,
): PackageResolution => {
  if (isRequire) {
    const path = joinPath(getParentDirectory(containingFile), specifier);
    const required = specifier.startsWith("file:")
      ? undefined
      : loadRequired(system, /(?:^|\/)\.{0,2}$/.test(specifier) ? `${path}/` : path);
    return required === undefined
      ? { file: undefined, isMissing: true, isAbsent: true }
      : { file: system.realpath(required), isMissing: false };
  }
  return resolveUrl(system, new URL(specifier, pathToFileURL(containingFile)), containingFile);
};

// Node's resolveAsCommonJS: the specifier that a failed import should have had, by what a require finds.
const getImportHint = (
  system: ProgramSystem,
  literal: ts.StringLiteralLike,
  containingFile: string,
) => {
  if (literal.text.startsWith("#")) return "";
  const specifier = literal.text.startsWith("file:")
    ? getSlashPath(process.getBuiltinModule("node:url").fileURLToPath(literal.text))
    : literal.text;
  const isPath = PATH_SPECIFIER.test(specifier);
  const found = isPath
    ? // Node requires it from a module without a file name, so in the working directory.
      resolvePath(system, specifier, joinPath(system.getCurrentDirectory(), "entry"), IS_REQUIRE)
        .file
    : resolvePackage(system, literal, containingFile, IS_REQUIRE, undefined, IS_HINT).file;
  if (found === undefined) return "";
  const url = pathToFileURL(found);
  const name = specifier.split("/")[0];
  const inside = found.lastIndexOf(`/node_modules/${name}/`);
  const relative = process
    .getBuiltinModule("node:path")
    .posix.relative(getParentDirectory(pathToFileURL(containingFile).pathname), url.pathname);
  const hint = /^\.\.?(?:\/|$)/.test(specifier)
    ? relative.startsWith("../")
      ? relative
      : `./${relative}`
    : isPath
      ? found
      : inside === -1
        ? url.href
        : [
            name,
            ...found
              .slice(inside + `/node_modules/${name}/`.length)
              .split("/")
              .map(encodeURIComponent),
          ].join("/");
  return hint === specifier ? "" : `\nDid you mean to import ${JSON.stringify(hint)}?`;
};

const getImportFailure = (
  system: ProgramSystem,
  literal: ts.StringLiteralLike,
  containingFile: string,
  resolved: PackageResolution,
  isLinkedSync: boolean,
): ResolutionFailure | undefined => {
  const specifier = literal.text;
  const base = getNativePath(containingFile);
  const sites = getThrowSites(system);
  const isThrown = isLinkedSync ? isThrowReported() : true;
  const error =
    resolved.encodedPath === undefined
      ? resolved.error
      : getSeparatorError(resolved.encodedPath, containingFile);
  if (error !== undefined) {
    if (isCaseDependentFailure(specifier, base, undefined)) return undefined;
    const thrownAt =
      isThrown === undefined ? undefined : isThrown ? sites?.[error.site] : sites?.rethrow;
    return {
      name: error.name,
      code: error.code,
      message: error.message,
      url: undefined,
      stderr:
        thrownAt === undefined
          ? undefined
          : `${thrownAt}\n\n${error.name} [${error.code}]: ${error.message} {\n  code: '${error.code}'\n}`,
    };
  }
  const path = resolved.missingPath;
  const absent = resolved.absentPackage;
  if (path === undefined && absent === undefined) return undefined;
  if (path === undefined && hasGlobalModules(system)) return undefined;
  const isDirectory = path !== undefined && system.directoryExists(path);
  const url =
    path === undefined
      ? undefined
      : PATH_SPECIFIER.test(specifier)
        ? new URL(specifier, pathToFileURL(containingFile)).href
        : pathToFileURL(path).href;
  if (isCaseDependentFailure(specifier, base, url)) return undefined;
  const hint = getImportHint(system, literal, containingFile);
  const site =
    isThrown === undefined
      ? undefined
      : !isThrown
        ? sites?.rethrow
        : hint !== ""
          ? sites?.hint
          : isDirectory
            ? sites?.directory
            : path === undefined
              ? sites?.package
              : sites?.module;
  const code = isDirectory ? "ERR_UNSUPPORTED_DIR_IMPORT" : "ERR_MODULE_NOT_FOUND";
  const text = isDirectory
    ? `Directory import '${path}' is not supported resolving ES modules imported from ${base}`
    : path === undefined
      ? `Cannot find package '${absent?.name}' imported from ${getNativePath(absent?.importer ?? "")}`
      : `Cannot find module '${path}' imported from ${base}`;
  const message = `${text}${hint}`;
  const inspect = process.getBuiltinModule("node:util").inspect;
  return {
    name: "Error",
    code,
    message,
    url,
    stderr:
      site === undefined
        ? undefined
        : `${site}\n\nError [${code}]: ${message} {\n  code: '${code}'${url === undefined ? "" : `,\n  url: ${inspect(url)}`}\n}`,
  };
};

// Bun lacks Node's module.registerHooks, so its files resolve by the port of Node's algorithm above.
const resolveWithBun = (
  system: ProgramSystem,
  literal: ts.StringLiteralLike,
  containingFile: string,
  isRequire: boolean,
  isLinkedSync: boolean,
) => {
  const specifier = literal.text;
  const isPath = PATH_SPECIFIER.test(specifier);
  const resolved = isPath
    ? resolvePath(system, specifier, containingFile, isRequire)
    : resolvePackage(system, literal, containingFile, isRequire);
  const isRequireAbsent = () =>
    resolved.isAbsent === true &&
    !specifier.startsWith("#") &&
    (isPath
      ? !isRequireCaseDependent(joinPath(getParentDirectory(containingFile), specifier))
      : !hasGlobalModules(system) && !isCaseDependentFailure(specifier, containingFile, undefined));
  return {
    file: resolved.file,
    isMissing: resolved.isMissing,
    failure: !isRequire
      ? getImportFailure(system, literal, containingFile, resolved, isLinkedSync)
      : isRequireAbsent()
        ? {
            name: "Error",
            code: "MODULE_NOT_FOUND",
            message: `Cannot find module '${specifier}'`,
            url: undefined,
            stderr: undefined,
          }
        : undefined,
  };
};

interface ModuleResolution {
  options: ts.CompilerOptions;
  cache: ts.ModuleResolutionCache;
}

// Node 26.15 loads an entry that it runs as an ES module, and links its graph, synchronously.
export const isLinkedSyncEntry = (entry: string, system: ProgramSystem) => {
  const absolute = system.resolvePath(entry);
  return (
    /\.m[jt]s$/.test(absolute) ||
    (!/\.c[jt]s$/.test(absolute) && getPackageType(absolute, system) === "module")
  );
};

const DECLARATION_FILE = /\.d\.(?:[^/]*\.)?[cm]?ts$/;

export const createModuleResolver = (entry: string, system: ProgramSystem) => {
  const entryProject = getProject(entry, system);
  const resolutions = new Map<ts.ParsedCommandLine | undefined, ModuleResolution>();
  const getResolution = (project: ts.ParsedCommandLine | undefined) => {
    const found = resolutions.get(project);
    if (found !== undefined) return found;
    const options: ts.CompilerOptions = {
      ...(project === undefined ? NODE_OPTIONS : getProjectOptions(project.options)),
      allowJs: true,
      resolveJsonModule: true,
      allowImportingTsExtensions: true,
      noDtsResolution: true,
    };
    const resolution = {
      options,
      cache: ts.createModuleResolutionCache(system.getCurrentDirectory(), (name) => name, options),
    };
    resolutions.set(project, resolution);
    return resolution;
  };
  const module = system.isHost ? getNodeModule() : undefined;
  const isLinkedSync = isLinkedSyncEntry(entry, system);
  return (literal: ts.StringLiteralLike, isRequire: boolean) => {
    const specifier = literal.text;
    const containingFile = system.resolvePath(literal.getSourceFile().fileName);
    const project = getProject(containingFile, system) ?? entryProject;
    const root = getPathRoot(containingFile) ?? "/";
    const named = /^\.\.?(?:\/|$)/.test(specifier)
      ? `${root}${decodeURIComponent(new URL(specifier, `file:///${containingFile.slice(root.length)}`).pathname).slice(1)}`
      : undefined;
    if (
      module !== undefined &&
      !isRequire &&
      named?.endsWith(".ts") &&
      containingFile.endsWith(".ts") &&
      project !== undefined &&
      project.options.configFilePath === entryProject?.options.configFilePath &&
      project.options.moduleResolution !== ts.ModuleResolutionKind.Bundler &&
      hasCheckedImport(literal, entry, named)
    ) {
      const node = resolveWithNode(module, specifier, containingFile, isRequire, isLinkedSync);
      return {
        file: node.file,
        isMissing: node.isMissing,
        failure: node.failure,
        isCheckedFile: node.file === named,
      };
    }
    const resolution = getResolution(project);
    const options = resolution.options;
    const manifest = specifier.startsWith("#")
      ? getPackageManifest(system.resolvePath(containingFile), system)
      : undefined;
    const typeScriptModule =
      manifest !== undefined &&
      hasImportsTarget(Reflect.get(Object(parseJson(system.readFile(manifest) ?? "")), "imports"))
        ? undefined
        : ts.resolveModuleName(
            specifier,
            containingFile,
            options,
            system,
            resolution.cache,
            undefined,
            isRequire ? ts.ModuleKind.CommonJS : ts.ModuleKind.ESNext,
          ).resolvedModule;
    const typeScriptFile = typeScriptModule?.resolvedFileName;
    if (
      !isRequire &&
      /\.[cm]?tsx?$/.test(containingFile) &&
      named !== undefined &&
      !system.fileExists(named) &&
      !system.directoryExists(named) &&
      typeScriptFile?.replace(/\.([cm]?)tsx?$/, ".$1js") === named
    ) {
      return { file: typeScriptFile, isMissing: false, failure: undefined, isCheckedFile: false };
    }
    const withNode =
      module !== undefined
        ? resolveWithNode(module, specifier, containingFile, isRequire, isLinkedSync)
        : system.isHost
          ? resolveWithBun(system, literal, containingFile, isRequire, isLinkedSync)
          : undefined;
    if (
      isRequire &&
      named !== undefined &&
      withNode?.isMissing === true &&
      /\.[cm]?tsx?$/.test(containingFile) &&
      typeScriptFile !== undefined &&
      /\.[cm]?tsx?$/.test(typeScriptFile) &&
      !DECLARATION_FILE.test(typeScriptFile) &&
      getProject(containingFile, system) !== undefined &&
      getProject(typeScriptFile, system) !== undefined
    ) {
      return { file: typeScriptFile, isMissing: false, failure: undefined, isCheckedFile: false };
    }
    const isPathMapped =
      named === undefined &&
      Object.keys(options.paths ?? {}).some((pattern) => {
        const star = pattern.indexOf("*");
        return star === -1
          ? specifier === pattern
          : specifier.length >= pattern.length - 1 &&
              specifier.startsWith(pattern.slice(0, star)) &&
              specifier.endsWith(pattern.slice(star + 1));
      });
    if (
      !isRequire &&
      EXTENSIONLESS_RESOLUTIONS.has(options.moduleResolution) &&
      typeScriptModule?.isExternalLibraryImport === false &&
      (withNode?.file === undefined
        ? named !== undefined || isPathMapped
        : isPathMapped &&
          /\.[cm]?tsx?$/.test(containingFile) &&
          !DECLARATION_FILE.test(typeScriptModule.resolvedFileName) &&
          !system.realpath(withNode.file).includes("/node_modules/") &&
          system.realpath(withNode.file) !== system.realpath(typeScriptModule.resolvedFileName))
    ) {
      const resolved = typeScriptModule.resolvedFileName;
      const base = resolved.slice(0, resolved.lastIndexOf("."));
      const candidates = BUNDLER_EXTENSIONS.map((extension) => `${base}${extension}`).filter(
        (candidate) => system.fileExists(candidate),
      );
      if (!specifier.endsWith(resolved.slice(base.length)) && candidates.length > 1) {
        throw new TlaTypeScriptError(
          `tla-ts can't tell which of ${candidates.map((candidate) => candidate.slice(candidate.lastIndexOf("/") + 1)).join(", ")} a bundler loads for ${specifier}, as bundlers pick different ones`,
          literal,
        );
      }
      return { file: resolved, isMissing: false, failure: undefined, isCheckedFile: false };
    }
    const node =
      withNode ??
      (!system.isHost && !/^(?:\.\.?(?:\/|$)|\/)/.test(specifier)
        ? resolvePackage(system, literal, containingFile, isRequire)
        : undefined);
    const file =
      node !== undefined
        ? node.file
        : typeScriptFile !== undefined &&
            typeScriptFile === named &&
            !(isRequire && /\.[cm]?tsx?$/.test(typeScriptFile))
          ? typeScriptFile
          : undefined;
    return {
      file,
      isMissing: node?.isMissing === true,
      failure: withNode?.failure,
      isCheckedFile: false,
    };
  };
};

interface ResolveTypedModuleOptions {
  isRequire: boolean;
}

export const resolveTypedModule = (
  resolveModule: ReturnType<typeof createModuleResolver>,
  literal: ts.StringLiteralLike,
  options: ResolveTypedModuleOptions,
  fileName: string,
  system: ProgramSystem,
) => {
  const resolved = resolveModule(literal, options.isRequire);
  if (resolved.file === undefined) return undefined;
  if (!resolved.isCheckedFile) {
    const typed = getTypedFile(literal, fileName, system);
    const getRealPath = (path: string) => system.realpath(system.resolvePath(path));
    if (typed !== undefined && getRealPath(resolved.file) !== getRealPath(typed)) {
      throw new TlaTypeScriptError(
        "tla-ts can't read the types of a module that Node loads from another file than TypeScript reads",
        literal,
      );
    }
  }
  return resolved.file;
};

const getPackageManifest = (path: string, system: ProgramSystem): string | undefined => {
  let current = path;
  for (;;) {
    const directory = getParentDirectory(current);
    if (directory.endsWith("/node_modules")) return undefined;
    const isRoot = isRootDirectory(directory);
    const manifest = `${directory}${isRoot ? "" : "/"}package.json`;
    if (system.fileExists(manifest)) return manifest;
    if (isRoot) return undefined;
    current = directory;
  }
};

export const isTypelessModule = (path: string, system = getHostSystem()) => {
  const absolute = system.resolvePath(path);
  return (
    !/\.m[jt]s$/.test(absolute) &&
    !absolute.includes("/node_modules/") &&
    getPackageManifest(absolute, system) !== undefined &&
    getPackageType(absolute, system) === undefined
  );
};

const getManifestType = (manifest: string, system: ProgramSystem) => {
  const type: unknown = JSON.parse(system.readFile(manifest) ?? "{}").type;
  return type === "commonjs" || type === "module" ? type : undefined;
};

const getPackageType = (path: string, system: ProgramSystem) => {
  const manifest = getPackageManifest(path, system);
  return manifest === undefined ? undefined : getManifestType(manifest, system);
};

export const getTypeModuleManifests = (
  files: readonly { path: string; kind: string }[],
  system: ProgramSystem,
) => {
  const manifests = files.map((file) => {
    const absolute = system.resolvePath(file.path);
    return file.kind === "module" && absolute.endsWith(".js")
      ? getPackageManifest(absolute, system)
      : undefined;
  });
  const typeModules = new Set(
    [...new Set(manifests)].filter(
      (manifest) => manifest !== undefined && getManifestType(manifest, system) === "module",
    ),
  );
  return manifests.map((manifest) => (typeModules.has(manifest) ? manifest : undefined));
};

const hasImportsTarget = (value: unknown): boolean =>
  typeof value === "string"
    ? value.startsWith("#")
    : typeof value === "object" && value !== null && Object.values(value).some(hasImportsTarget);

const moduleSyntaxCache = new Map<string, { text: string; result: boolean }>();

export const hasModuleSyntax = (path: string, text: string) => {
  const cached = moduleSyntaxCache.get(path);
  if (cached !== undefined && cached.text === text) return cached.result;
  const result = containsModuleSyntax(
    path,
    /\.[cm]?ts$/.test(path)
      ? stripTypes(
          getRunSourceFile(path, text)?.file ??
            ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS),
        )
      : text,
  );
  if (text.length <= 262144) {
    if (moduleSyntaxCache.size >= 64) moduleSyntaxCache.clear();
    moduleSyntaxCache.set(path, { text, result });
  }
  return result;
};

export const getStaticModuleFormat = (
  path: string,
  system = getHostSystem(),
): "module" | "commonjs" | undefined => {
  const absolute = system.resolvePath(path);
  if (/\.m[jt]s$/.test(absolute)) return "module";
  if (/\.c[jt]s$/.test(absolute)) return "commonjs";
  const type = getPackageType(absolute, system);
  if (type === undefined) return undefined;
  return type === "module" && /\.[jt]sx?$/.test(absolute) ? "module" : "commonjs";
};

export const getModuleFormat = (
  path: string,
  text: string,
  system = getHostSystem(),
): "module" | "commonjs" => {
  const absolute = system.resolvePath(path);
  return (
    getStaticModuleFormat(absolute, system) ??
    (hasModuleSyntax(absolute, text) ? "module" : "commonjs")
  );
};

export const getTypelessManifest = (path: string, text: string, system: ProgramSystem) => {
  const absolute = system.resolvePath(path);
  return /\.[jt]s$/.test(absolute) &&
    isTypelessModule(absolute, system) &&
    hasModuleSyntax(absolute, text)
    ? getPackageManifest(absolute, system)
    : undefined;
};
