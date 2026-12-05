import { runInThisContext } from "node:vm";
import { describe, expect, it } from "vite-plus/test";
import { getHostSystem } from "../../src/typescript/system";
import {
  getBuiltinFacade,
  getInternalFacade,
  LIBRARIES,
  PRIMORDIALS,
} from "../../src/typescript/spec/node-library";
import { HOST_MODULES } from "../../src/typescript/spec/node-host";

const system = getHostSystem();

const getText = (path: string) =>
  path.startsWith("node:tla-ts/")
    ? getInternalFacade(path, system)?.text
    : getBuiltinFacade(`${path}:commonjs`, system)?.text;

const getModules = () => {
  const texts = new Map<string, string>();
  const visit = (path: string) => {
    const text = texts.has(path) ? undefined : getText(path);
    if (text === undefined) return;
    texts.set(path, text);
    for (const match of text.matchAll(/require\("(node:[^"]+)"\)/g)) visit(match[1]);
  };
  for (const name of LIBRARIES.keys()) {
    if (!HOST_MODULES.includes(name) && getText(name)?.includes("const bindings = {") === true) {
      visit(name);
    }
  }
  return texts;
};

const getExports = (text: string, prelude: object): object => {
  const module = { exports: {} };
  const run: unknown = runInThisContext(`(function (exports, require, module) {${text}\n})`);
  if (typeof run === "function") {
    Reflect.apply(run, undefined, [
      module.exports,
      (name: string) => (name === PRIMORDIALS ? prelude : {}),
      module,
    ]);
  }
  return module.exports;
};

describe("the modules that run Node's own source", () => {
  it("model each function of a binding of Node that the running Node's source destructures", () => {
    const modules = getModules();
    const prelude = getExports(modules.get(PRIMORDIALS) ?? "", {});
    const missing = [...modules].flatMap((entry) =>
      [...entry[1].matchAll(/const \{([^;]*?)\} = internalBinding\('([^']+)'\);/g)].flatMap(
        (match) => {
          const binding = modules.get(`node:tla-ts/binding/${match[2]}`);
          const keys = binding === undefined ? [] : Reflect.ownKeys(getExports(binding, prelude));
          return match[1]
            .replace(/\{[^}]*\}/g, "")
            .split(",")
            .flatMap((element) => /^\s*(\w+)/.exec(element)?.[1] ?? [])
            .filter((name) => !keys.includes(name))
            .map((name) => `${entry[0]}: ${match[2]}.${name}`);
        },
      ),
    );
    expect(missing).toEqual([]);
  });
});
