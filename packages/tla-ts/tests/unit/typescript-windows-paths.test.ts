import { join, posix, win32 } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";
import { findPackageDirectory } from "../../src/typescript/common-js";
import { getLiveHostProcess } from "../../src/typescript/host-env";
import { getParentDirectory, joinPath } from "../../src/paths";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import { getModuleKeys } from "../../src/typescript/spec/module-order";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { getModuleFormat } from "../../src/typescript/spec/resolve";
import { createMemorySystem, type ProgramSystem } from "../../src/typescript/system";

const toSlashes = (path: string) => path.replaceAll("\\", "/");

const FILES = new Map([
  ["/shop/package.json", '{ "name": "shop", "type": "module" }'],
  ["/shop/paths.cjs", "module.exports = [__filename, __dirname];\n"],
  ["/shop/lib/price.ts", "export const price: number = 2;\n"],
  ["/loose.ts", "export const loose = 1;\n"],
  ["/loose.cjs", "module.exports = [__filename, __dirname];\n"],
]);

const createWindowsSystem = (root: string, main: string, source: string): ProgramSystem => {
  const memory = createMemorySystem(FILES, { fileName: main, source });
  const resolvePath = (path: string) => toSlashes(win32.resolve(`${root}\\shop`, path));
  const getMemoryPath = (path: string) => resolvePath(path).slice(root.length);
  return {
    ...memory,
    fileExists: (path) => memory.fileExists(getMemoryPath(path)),
    directoryExists: (path) => memory.directoryExists(getMemoryPath(path)),
    getDirectories: (path) => memory.getDirectories(getMemoryPath(path)),
    readFile: (path) => memory.readFile(getMemoryPath(path)),
    realpath: resolvePath,
    resolvePath,
    getNativePath: (path) => path.replaceAll("/", "\\"),
    getCurrentDirectory: () => resolvePath("."),
    getProcess: getLiveHostProcess,
  };
};

const ROOTS = ["C:", "\\\\server\\share"];

describe("the directories of a path", () => {
  it.each([
    "C:\\shop\\lib\\price.ts",
    "C:\\price.ts",
    "C:\\",
    "\\\\server\\share\\lib\\price.ts",
    "\\\\server\\share\\price.ts",
    "\\\\server\\share\\",
  ])("gives %s the parent that Node gives it", (path) => {
    expect(getParentDirectory(toSlashes(path))).toBe(toSlashes(win32.dirname(path)));
  });

  it.each(["/shop/lib/price.ts", "/price.ts", "/"])(
    "gives %s the parent that Node gives it",
    (path) => {
      expect(getParentDirectory(path)).toBe(posix.dirname(path));
    },
  );

  it.each([
    ["C:\\shop\\lib", "../main.ts"],
    ["C:\\shop", "../../../main.ts"],
    ["C:\\", "./main.ts"],
    ["\\\\server\\share\\lib", "../main.ts"],
    ["\\\\server\\share\\", "../../main.ts"],
  ])("joins %s and %s as Node does", (directory, relative) => {
    expect(joinPath(toSlashes(directory), relative)).toBe(
      toSlashes(win32.join(directory, relative)),
    );
  });
});

describe.each(ROOTS)("a program under %s", (root) => {
  const system = createWindowsSystem(root, "/shop/main.ts", "");
  const slashRoot = toSlashes(root);

  it("stops the walk to its package.json at the root", () => {
    expect(findPackageDirectory(system, `${slashRoot}/loose.ts`)).toBeUndefined();
    expect(getModuleFormat(`${slashRoot}/loose.ts`, "export {};", system)).toBe("module");
    expect(findPackageDirectory(system, `${slashRoot}/shop/lib/price.ts`)).toBe(
      `${slashRoot}/shop`,
    );
  });

  it("gives a module the key it has on Linux", () => {
    const memory = createMemorySystem(FILES, { fileName: "/shop/main.ts", source: "" });
    expect(getModuleKeys([{ path: `${slashRoot}/shop/lib/price.ts` }], system)).toEqual(
      getModuleKeys([{ path: "/shop/lib/price.ts" }], memory),
    );
  });

  it.each([
    ["shop", "./lib/price.ts", "./paths.cjs"],
    ["", "./shop/lib/price.ts", "./loose.cjs"],
  ])("reads the paths Node gives it in %s", async (directory, price, paths) => {
    const file = win32.join(`${root}\\`, directory, "main.ts");
    const commonJsFile = win32.join(`${root}\\`, directory, paths);
    const expected = [
      file,
      file,
      win32.dirname(file),
      commonJsFile,
      win32.dirname(commonJsFile),
    ].join();
    const source = `import { price } from "${price}";
import paths from "${paths}";
const seen = [process.argv[1], import.meta.filename, import.meta.dirname, ...paths].join();
if (seen !== ${JSON.stringify(expected)}) throw new Error(seen);
export const total = price;
`;
    const compiled = compileToJsTla(
      source,
      toSlashes(file),
      prepareRuntime(join(import.meta.dirname, "../../ecmascript")),
      {
        isModule: true,
        system: createWindowsSystem(root, posix.join("/", directory, "main.ts"), source),
      },
    );
    const result = await check({ ...compiled, workers: 1 });
    expect(result.status).toBe("success");
  });
});
