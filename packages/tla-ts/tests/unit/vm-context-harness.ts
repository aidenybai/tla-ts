import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { compileFunction, constants, createContext } from "node:vm";

const HOST_GLOBALS = [
  "AbortController",
  "AbortSignal",
  "Buffer",
  "TextDecoder",
  "TextEncoder",
  "URL",
  "clearImmediate",
  "clearTimeout",
  "performance",
  "process",
  "queueMicrotask",
  "setImmediate",
  "setTimeout",
  "structuredClone",
];

type Package = typeof import("../../src/index");

// As Jest and Vitest's vm pools load a CommonJS package: it runs in a new context, and Node's own modules come from the main one.
const loadPackage = (entry: string): Package => {
  const context = createContext(
    Object.fromEntries(HOST_GLOBALS.map((name) => [name, Reflect.get(globalThis, name)])),
  );
  const loaded = new Map<string, { exports: Package }>();
  const load = (path: string): Package => {
    const known = loaded.get(path);
    if (known !== undefined) return known.exports;
    const hostRequire = createRequire(path);
    const module = { exports: Object.create(null) };
    loaded.set(path, module);
    compileFunction(
      readFileSync(path, "utf8"),
      ["exports", "require", "module", "__filename", "__dirname"],
      {
        filename: path,
        parsingContext: context,
        importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
      },
    )(
      module.exports,
      (id: string) => (id.startsWith(".") ? load(resolve(dirname(path), id)) : hostRequire(id)),
      module,
      path,
      dirname(path),
    );
    return module.exports;
  };
  return load(entry);
};

const tla = loadPackage(join(import.meta.dirname, "../../dist/index.cjs"));
const [fileName, workers] = process.argv.slice(2);
const source = readFileSync(fileName, "utf8");
try {
  const result = fileName.endsWith(".tla")
    ? await tla.check({
        source,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "IOUtils"
            ? "---- MODULE IOUtils ----\nIODeserialize(absoluteFilename, compressed) == CHOOSE value : TRUE\n===="
            : undefined,
        overriddenModules: new Set(["IOUtils"]),
        readFile: (path) => readFileSync(path),
        workers: 1,
      })
    : await tla.check({
        ...(await tla.compile({ source, fileName })),
        workers: Number(workers ?? 1),
      });
  console.log(JSON.stringify([result.status, result.distinctStates, result.violation?.message]));
} catch (error) {
  console.log(
    JSON.stringify([error instanceof tla.TlaError ? "TlaError" : "other", String(error)]),
  );
}
