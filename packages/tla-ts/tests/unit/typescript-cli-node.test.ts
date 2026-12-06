import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import {
  copyFixtures,
  getExit,
  isViolatedInNode,
  runCli,
  runNode,
  SOURCE_CLI,
} from "./typescript-cli-harness";

// A program that checks the facts that Node prints of it, or other facts.
const writeFacts = (file: string, getText: (check: string) => string, isWrong: boolean) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, file), getText("console.log(facts);"));
  const facts = runNode(directory, file).stdout.trim();
  writeFileSync(
    join(directory, file),
    getText(
      `if (facts !== ${JSON.stringify(isWrong ? `${facts}|` : facts)}) throw new Error(facts);`,
    ),
  );
  return directory;
};

describe("the CLI with TypeScript files", () => {
  describe("parses a file of a long chain of JSDoc types as Node does", () => {
    const getScript = (expected: number) =>
      `${Array.from({ length: 3000 }, (_value, index) => `/** @typedef {Kind${index + 1} | ${index}} Kind${index} */`).join("\n")}\n/** @typedef {3000} Kind3000 */\n/** @type {Kind0} */\nconst kind = [0].length - 1;\nif (kind !== ${expected}) throw new RangeError("kind " + kind);\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "kinds.js"), getScript(0));
      const result = runCli(directory, ["kinds.js"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "kinds.js"), getScript(1));
      const result = runCli(directory, ["kinds.js"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "kinds.js")));
      expect(result.status).toBe(1);
    });
  });

  it("stops under Bun, whose globals aren't Node's", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "global.mjs"),
      'if (typeof Object.getOwnPropertyDescriptor(globalThis, "process").get !== "function") throw new Error("data");\n',
    );
    expect(runNode(directory, "global.mjs").status).toBe(0);
    const result = spawnSync("bun", [SOURCE_CLI, "global.mjs"], {
      cwd: directory,
      encoding: "utf8",
    });
    expect(result.status).not.toBe(1);
    expect(result.stderr).toMatch(/tla-ts can't record the host on Bun \d/);
  });

  describe.each([
    [
      "a CommonJS entry that requires a file",
      "main.cjs",
      (expected: number) =>
        `const helper = require("./helper.cjs");\nif (helper.two !== ${expected} || typeof __filename !== "string" || typeof __dirname !== "string" || module.exports !== exports) throw new Error("helper " + helper.two);\n`,
    ],
    [
      "a .js entry whose syntax makes it a module",
      "main.js",
      (expected: number) =>
        `export {};\nconst two = await Promise.resolve(2);\nif (two !== ${expected}) throw new Error("two " + two);\n`,
    ],
    [
      "a .js entry in a package of modules",
      "typed/main.js",
      (expected: number) =>
        `const two = typeof import.meta.url === "string" ? 2 : 0;\nif (two !== ${expected}) throw new Error("two " + two);\n`,
    ],
  ])("runs %s as Node does", (_value, file, getScript) => {
    const write = (expected: number) => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "typed"));
      writeFileSync(join(directory, "typed/package.json"), '{ "type": "module" }\n');
      writeFileSync(join(directory, "helper.cjs"), "module.exports = { two: 2 };\n");
      writeFileSync(join(directory, file), getScript(expected));
      return directory;
    };

    it("agrees with Node", () => {
      const directory = write(2);
      expect(runNode(directory, file).status).toBe(0);
      expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = write(3);
      const result = runCli(directory, [file]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
      expect(result.status).toBe(1);
    });
  });

  it("exits with Node's code and stderr for a module below its package, given by a relative path", () => {
    const directory = copyFixtures("passing");
    mkdirSync(join(directory, "lib"));
    writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
    const getScript = (limit: number) =>
      `const total = [1].length;\nif (total !== ${limit}) throw new RangeError("total " + total);\n`;
    writeFileSync(join(directory, "lib/main.js"), getScript(1));
    expect(getExit(runCli(directory, ["lib/main.js"]))).toEqual([0, ""]);
    writeFileSync(join(directory, "lib/main.js"), getScript(2));
    const result = runCli(directory, ["lib/main.js"]);
    expect(getExit(result)).toEqual(getExit(runNode(directory, "lib/main.js")));
    expect(result.status).toBe(1);
  });

  describe("imports Node's async_hooks as Node does", () => {
    const getModule = (operator: string) =>
      `import { AsyncLocalStorage, AsyncResource as Resource } from "node:async_hooks";\nimport hooks from "async_hooks";\nconst isSame = hooks === process.getBuiltinModule("async_hooks") && hooks.AsyncLocalStorage === AsyncLocalStorage && hooks.AsyncResource === Resource;\nif ((isSame && typeof AsyncLocalStorage === "function") ${operator} true) throw new Error("hooks");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "hooks.mjs"), getModule("!=="));
      expect(runNode(directory, "hooks.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["hooks.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "hooks.mjs"), getModule("==="));
      const result = runCli(directory, ["hooks.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "hooks.mjs")));
      expect(result.status).toBe(1);
    });

    it("stops at an import of a name that it doesn't model", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "hooks.mjs"),
        'import { createHook } from "node:async_hooks";\nconsole.log(typeof createHook);\n',
      );
      expect(runNode(directory, "hooks.mjs").status).toBe(0);
      const result = runCli(directory, ["hooks.mjs"]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        "tla-ts can't import createHook of node:async_hooks, of which it models AsyncLocalStorage and AsyncResource",
      );
    });
  });

  describe("models the values of Node's process that each run of the program shares", () => {
    const FACTS = `[process === globalThis.process, env === process.env, argv.length, argv[0] === process.execPath, argv[1], platform, process.arch, cwd(), cwd === process.cwd, cwd.name, cwd.length, "PATH" in env, env.PATH, "TLA_TS_ABSENT" in env, env.TLA_TS_ABSENT, process.version, process.versions.node, Object.getOwnPropertyDescriptor(process.versions, "node").writable, process.stdout.isTTY, process.stdout.columns, process.stderr.isTTY, process.exitCode].map(String).join("|")`;
    const getModule = (check: string) =>
      `import process from "node:process";\nimport { argv, cwd, env, platform } from "process";\nconst facts = ${FACTS};\n${check}\n`;
    const getScript = (check: string) =>
      `const process = require("node:process");\nif (process !== require("process") || process !== globalThis.process.getBuiltinModule("process")) throw new Error("process");\nconst { argv, cwd, env, platform } = process;\nconst facts = ${FACTS};\n${check}\n`;
    describe.each([
      ["an ES module's import", "facts.mjs", getModule],
      ["a CommonJS module's require", "facts.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    it("keeps the process in the state of a model of a module's exports", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "platform.ts"),
        'import process from "node:process";\nexport const isPlatform = (name: "linux" | "darwin"): boolean => process.platform === name;\n',
      );
      expect(runNode(directory, "platform.ts").status).toBe(0);
      const result = runCli(directory, ["platform.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it.each(["pid", "uptime", "memoryUsage"])(
      "stops at a read of process.%s, which differs from run to run",
      (name) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "read.mjs"), `const read = process.${name};\n`);
        expect(runNode(directory, "read.mjs").status).toBe(0);
        const result = runCli(directory, ["read.mjs"]);
        expect([0, 1]).not.toContain(result.status);
        expect(result.stdout + result.stderr).toContain(
          `tla-ts can't read process.${name}, whose value differs from run to run`,
        );
      },
    );

    describe("reads undefined from a key that Node's process lacks, as Effect's pretty logger reads isBun", () => {
      const getText = (check: string) =>
        `Object.prototype.marked = 1;\nconst facts = [globalThis.process?.isBun, process.marked].map(String).join("|");\n${check}\n`;

      it("agrees with Node", () => {
        const directory = writeFacts("absent.mjs", getText, false);
        expect(runNode(directory, "absent.mjs").status).toBe(0);
        expect(getExit(runCli(directory, ["absent.mjs"]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts("absent.mjs", getText, true);
        const result = runCli(directory, ["absent.mjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, "absent.mjs")));
        expect(result.status).toBe(1);
      });
    });

    it("stops at process.mainModule, which Node defines where a CommonJS module is the entry", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "main.cjs"),
        'if (process.mainModule === undefined) throw new Error("mainModule");\n',
      );
      expect(runNode(directory, "main.cjs").status).toBe(0);
      const result = runCli(directory, ["main.cjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run the host's process, which JS.tla leaves out",
      );
    });
  });

  describe("runs Node's own path module", () => {
    const FACTS = `[path.join("a", "b/../c", "./d"), path.join("/x/", ".."), path.resolve("q"), path.sep, path.delimiter, path.dirname("/a/b/c.txt"), path.basename("/a/b/c.txt", ".txt"), path.extname("x.tar.gz"), path.relative("/a/b/c", "/a/d"), path.normalize("a//b/./c/.."), path.isAbsolute("x"), JSON.stringify(path.parse("/home/u/f.txt")), path.format({ dir: "/d", name: "n", ext: "e" }), path.posix === path, path.join.name, path.join.length, path.format.name, path.win32.join("a", "b"), path.win32.resolve("C:\\\\x", "..\\\\y"), path.toNamespacedPath("/x"), path.join.toString(), path._makeLong === path.toNamespacedPath].map(String).join("|")`;
    const getModule = (check: string) =>
      `import path, { join, sep } from "node:path";\nimport * as namespace from "path";\nif (join !== path.join || sep !== path.sep || namespace.default !== path) throw new Error("path");\nconst facts = ${FACTS} + "|" + Object.keys(namespace).join();\n${check}\n`;
    const getScript = (check: string) =>
      `const path = require("path");\nif (path !== require("node:path")) throw new Error("path");\nconst facts = ${FACTS};\n${check}\n`;

    describe.each([
      ["an ES module's import", "path.mjs", getModule],
      ["a CommonJS module's require", "path.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });
    it("imports node:path/posix and node:path/win32 as Node does", () => {
      const getPaths = (check: string) =>
        `import posix, { join } from "node:path/posix";\nimport win32 from "path/win32";\nimport path from "node:path";\nconst facts = [posix === path.posix, win32 === path.win32, join === path.join, win32.join("a", "b"), posix.sep].join();\n${check}\n`;
      const directory = writeFacts("paths.mjs", getPaths, false);
      expect(runNode(directory, "paths.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["paths.mjs"]))).toEqual([0, ""]);
      const wrong = writeFacts("paths.mjs", getPaths, true);
      const result = runCli(wrong, ["paths.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(wrong, "paths.mjs")));
      expect(result.status).toBe(1);
    });

    it("stops at an argument that Node rejects", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "join.mjs"),
        'import path from "node:path";\npath.join("a", 1);\n',
      );
      expect(runNode(directory, "join.mjs").stderr).toContain("ERR_INVALID_ARG_TYPE");
      const result = runCli(directory, ["join.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run a function of Node's built-in module on an argument that Node rejects",
      );
    });
  });

  describe("runs Node's own url and querystring modules", () => {
    const FACTS = `[
  pathToFileURL("/tmp/a b#c%d").href,
  new URL("../x?y#z", "http://u:p@Example.COM:8080/a/b").href,
  new URL("https://h.com:443/p").port,
  new URL("http://h/").origin,
  new URL("file:///a/%41").pathname,
  URL.canParse("nope"),
  String(URL.parse("x:", "y")),
  URL.canParse("/a", "http://h"),
  new URL("http://0x7f.1/").host,
  new URL("http://h/?a=1&b=2&a=3").searchParams.getAll("a").join(),
  new URLSearchParams({ q: "a b", r: "\\u00e9" }).toString(),
  JSON.stringify({ u: new URL("http://h/p") }),
  String(new URL("HTTP://H/../A")),
  Object.keys(URL).join(),
  url.URL === URL,
  querystring.stringify({ a: [1, 2], b: "c d" }),
  JSON.stringify(querystring.parse("a=1&a=2&b=%20")),
  (() => {
    try {
      new URL("nope");
    } catch (error) {
      return [error instanceof TypeError, error.code, error.input, error.message, Object.keys(error).join()].join();
    }
  })(),
].map(String).join("|")`;
    const getModule = (check: string) =>
      `import url, { fileURLToPath, pathToFileURL, URL, URLSearchParams } from "node:url";\nimport * as namespace from "url";\nimport querystring from "node:querystring";\nconst facts = ${FACTS} + "|" + fileURLToPath(import.meta.url).endsWith("url.mjs") + "|" + (namespace.default === url) + "|" + Object.keys(namespace).join();\n${check}\n`;
    const getScript = (check: string) =>
      `const url = require("url");\nconst querystring = require("querystring");\nif (url !== require("node:url") || querystring !== require("node:querystring")) throw new Error("url");\nconst { pathToFileURL, URL, URLSearchParams } = url;\nconst facts = ${FACTS} + "|" + url.fileURLToPath(pathToFileURL(__filename));\n${check}\n`;

    describe.each([
      ["an ES module's import", "url.mjs", getModule],
      ["a CommonJS module's require", "url.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    it.each([
      [
        "a URL whose host is an IPv6 address",
        'new URL("http://[::1]/");',
        "tla-ts can't run Node's URL parser on this URL, which it doesn't model yet",
      ],
      [
        "url.parse, which asks V8 whether its caller is a package's",
        'url.parse("http://x.com/");',
        "tla-ts can't run this part of Node's built-in module, which reads Node's internals",
      ],
    ])("stops at %s", (_name, call, message) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "stop.mjs"),
        `import url, { URL } from "node:url";\n${call}\nconsole.log(url.URL === URL);\n`,
      );
      expect(runNode(directory, "stop.mjs").stdout).toBe("true\n");
      const result = runCli(directory, ["stop.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(message);
    });
  });

  describe("runs Node's own util/types module, on the internal slots of each value", () => {
    const FACTS = `[
  types.isDate(new Date()), types.isDate({}), types.isRegExp(/x/), types.isRegExp(RegExp.prototype),
  types.isMap(new Map()), types.isMap(new Proxy(new Map(), {})), types.isProxy(new Proxy({}, {})),
  types.isSet(new Set()), types.isWeakMap(new WeakMap()), types.isWeakSet(new WeakSet()),
  types.isPromise(Promise.resolve()), types.isPromise({ then() {} }), types.isNativeError(new (class extends Error {})()),
  types.isNativeError(Object.create(Error.prototype)), types.isAsyncFunction(async () => {}),
  types.isAsyncFunction(async function* () {}), types.isGeneratorFunction(function* () {}),
  types.isGeneratorObject((function* () {})()), types.isArgumentsObject((function () { return arguments; })()),
  types.isArgumentsObject([]), types.isBoxedPrimitive(Object(1n)), types.isNumberObject(Object(1)),
  types.isStringObject(new String("")), types.isSymbolObject(Object(Symbol())), types.isBooleanObject(new Boolean()),
  types.isArrayBuffer(new ArrayBuffer(1)), types.isAnyArrayBuffer(new ArrayBuffer(1)), types.isUint8Array(new Uint8Array(1)),
  types.isTypedArray([]), types.isDataView(new DataView(new ArrayBuffer(1))), types.isMapIterator(new Map().keys()),
  types.isSetIterator(new Set().values()), types.isExternal({}), Object.keys(types).join(), JSON.stringify(types.isDate.name),
  types.isDate.length, typeof types.isDate.prototype, String(types.isDate), types.isUint8Array.name,
].join("|")`;
    const getModule = (check: string) =>
      `import types from "node:util/types";\nimport * as named from "util/types";\nconst facts = ${FACTS} + "|" + types.isModuleNamespaceObject(named) + "|" + (types === named.default);\n${check}\n`;
    const getScript = (check: string) =>
      `const types = require("util/types");\nif (types !== require("node:util/types")) throw new Error("types");\nconst facts = ${FACTS};\n${check}\n`;

    describe.each([
      ["an ES module's import", "types.mjs", getModule],
      ["a CommonJS module's require", "types.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });
  });

  describe("runs Node's own buffer module", () => {
    const FACTS = `[
  text.toString("hex"), text.toString("base64"), text.length, Buffer.byteLength("\\u{1F600}"), text.toString(),
  Buffer.from("aGk=", "base64").toString(), Buffer.from("ff0g", "hex").toString("hex"), Buffer.concat([text, Buffer.from([1, 2])]).toString("hex"),
  text.indexOf("llo"), text.lastIndexOf(0x6c), text.includes("z"), Buffer.compare(text, Buffer.from("h")), text.equals(Buffer.from(text)),
  text.readUInt16BE(0), text.readInt32LE(1), Buffer.alloc(5, "ab").toString(), Buffer.from("\\ud800").toString("hex"),
  Buffer.from([0xe2, 0x82]).toString(), JSON.stringify(Buffer.from([1, 2])), Buffer.isBuffer(text), Buffer.isEncoding("UCS-2"),
  text.subarray(1, 3).toString("latin1"), text.slice(-3).toString("ucs2"), Buffer.from("\\u00e9", "latin1").toString("base64url"),
  text instanceof Uint8Array, Object.getPrototypeOf(Buffer) === Uint8Array,
].join("|")`;
    const getModule = (check: string) =>
      `import { Buffer, isUtf8, isAscii, kMaxLength } from "node:buffer";\nimport * as all from "buffer";\nconst text = Buffer.from("h\\u00e9llo \\u{1F600}");\nconst facts = ${FACTS} + "|" + [isUtf8(text), isAscii(text), typeof kMaxLength, Object.keys(all).join(), all.Buffer === Buffer, typeof all.Blob].join();\n${check}\n`;
    const getScript = (check: string) =>
      `const { Buffer, constants } = require("buffer");\nif (require("node:buffer").Buffer !== Buffer) throw new Error("buffer");\nconst text = Buffer.from("h\\u00e9llo \\u{1F600}");\nconst facts = ${FACTS} + "|" + Object.keys(constants).join();\n${check}\n`;

    describe.each([
      ["an ES module's import", "buffer.mjs", getModule],
      ["a CommonJS module's require", "buffer.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    it("stops at Buffer.allocUnsafe, whose bytes are whatever the host's memory held", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "unsafe.mjs"),
        'import { Buffer } from "node:buffer";\nconsole.log(Buffer.allocUnsafe(4).length);\n',
      );
      expect(runNode(directory, "unsafe.mjs").stdout).toBe("4\n");
      const result = runCli(directory, ["unsafe.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't give the bytes of memory that Node's Buffer.allocUnsafe leaves as it finds them",
      );
    });
  });

  describe("runs Node's own util module", () => {
    const FACTS = `[
  util.format("%s|%d|%i|%f|%j|%o|%O|%%|%c", "a", 42.5, 42.5, "1.5", { a: [1] }, [1, { b: 2 }], { c: "d" }, "color"),
  util.format(1, "two", { three: 3 }, [4], null, undefined, Symbol("s"), 5n),
  util.inspect({ a: 1, b: "x", c: [1, 2, { d: new Map([[1, { e: 2 }]]) }], f: new Set(["g"]), h: () => {} }),
  util.inspect(["a".repeat(12), "b".repeat(12)], { breakLength: 20 }),
  util.inspect({ deep: { er: { est: { nested: 1 } } } }, { depth: 1 }),
  util.inspect(Array.from({ length: 8 }, (_value, index) => index * 1000)),
  util.inspect(new Date(0)), util.inspect(/re/g), util.inspect(-0), util.inspect("q'uo\\"te"), util.inspect(new Uint8Array([1, 2])),
  util.inspect({ [util.inspect.custom]: () => "CUSTOM" }), util.inspect(class Point {}), util.inspect(async function load() {}),
  util.isDeepStrictEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), util.isDeepStrictEqual([1], ["1"]),
  util.isDeepStrictEqual(new Map([[1, 2]]), new Map([[1, 2]])), util.isDeepStrictEqual(new Set([NaN]), new Set([NaN])),
  util.types.isPromise(Promise.resolve()), util.types === types, util.stripVTControlCharacters("\\u001B[1mx\\u001B[22m"),
  util.toUSVString("a\\ud800"), util.inherits.length, util.TextEncoder === TextEncoder, typeof util.promisify.custom,
  util.promisify((value, callback) => callback(null, value)).length, util.deprecate(() => 1, "gone").name,
  Object.keys(util).length,
].join("|")`;
    const PROMISED = `util.promisify((value, callback) => callback(null, value + 1))(1).then((value) => [facts, value, util.callbackify(async () => 2).length].join("|"))`;
    const getModule = (check: string) =>
      `import util, { types, format } from "node:util";\nconst facts = ${FACTS} + "|" + (format === util.format) + "|" + (process.getBuiltinModule("node:util") === util);\nconst all = await ${PROMISED};\n${check.replaceAll("facts", "all")}\n`;
    const getScript = (check: string) =>
      `const util = require("util");\nconst types = require("util/types");\nif (util !== require("node:util") || util !== process.getBuiltinModule("util")) throw new Error("util");\nconst facts = ${FACTS};\n${PROMISED}.then((all) => {\n${check.replaceAll("facts", "all")}\n});\n`;

    describe.each([
      ["an ES module's import", "util.mjs", getModule],
      ["a CommonJS module's require", "util.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    it.each([
      [
        "a null-prototype object, whose constructor V8 names",
        "util.inspect(Object.create(null));",
        "tla-ts can't run this part of Node's built-in module, which reads Node's internals",
      ],
    ])("stops at %s", (_name, call, message) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "stop.mjs"),
        `import util from "node:util";\n${call}\nconsole.log("ok");\n`,
      );
      expect(runNode(directory, "stop.mjs").stdout).toBe("ok\n");
      const result = runCli(directory, ["stop.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(message);
    });
  });

  describe("runs Node's own string_decoder module", () => {
    const FACTS = `(() => {
  const seen = [];
  for (const encoding of ["utf8", "utf16le", "base64", "hex", "latin1"]) {
    const decoder = new StringDecoder(encoding);
    seen.push(decoder.write(Buffer.from([0xe2, 0x82])), decoder.write(Buffer.from([0xac, 0x41, 0xf0])), decoder.lastNeed, decoder.lastTotal, decoder.end(Buffer.from([0x9f])));
  }
  return seen.map((value) => (typeof value === "string" ? Array.from({ length: value.length }, (_value, index) => value.charCodeAt(index)).join(".") : value)).join("|");
})()`;
    const getModule = (check: string) =>
      `import { StringDecoder } from "node:string_decoder";\nimport { Buffer } from "node:buffer";\nconst facts = ${FACTS};\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("decoder.mjs", getModule, false);
      expect(runNode(directory, "decoder.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["decoder.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("decoder.mjs", getModule, true);
      const result = runCli(directory, ["decoder.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "decoder.mjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("runs Node's own os module, on the values of the host that each run shares", () => {
    const getModule = (check: string) =>
      `import os from "node:os";\nimport * as named from "os";\nconst facts = [JSON.stringify(os.EOL), os.devNull, os.arch(), \`\${os.arch}\`, os.platform(), os.type(), os.release(), os.version(), os.machine(), os.endianness(), os.homedir(), \`\${os.hostname}\`, os.tmpdir(), os.totalmem(), os.availableParallelism(), os.availableParallelism.name, Object.keys(named).join(), JSON.stringify(os.constants.signals), Object.isFrozen(os.constants.signals), Object.getPrototypeOf(os.constants.priority)].map(String).join("|");\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("os.mjs", getModule, false);
      expect(runNode(directory, "os.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["os.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("os.mjs", getModule, true);
      const result = runCli(directory, ["os.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "os.mjs")));
      expect(result.status).toBe(1);
    });

    it("stops at a value that differs from run to run", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "free.mjs"),
        'import os from "node:os";\nconsole.log(os.freemem() > 0);\n',
      );
      expect(runNode(directory, "free.mjs").stdout).toBe("true\n");
      const result = runCli(directory, ["free.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't read os.freemem, whose value differs from run to run",
      );
    });
  });

  describe("runs Node's own assert module where its assertions hold", () => {
    const getModule = (check: string) =>
      `import assert, { strictEqual, deepStrictEqual } from "node:assert";\nimport strict from "node:assert/strict";\nassert(1);\nassert.ok("x");\nstrictEqual(1, 1);\ndeepStrictEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] });\nassert.notStrictEqual(1, 2);\nassert.throws(() => {\n  throw new TypeError("e");\n}, TypeError);\nassert.match("abc", /b/);\nconst facts = [Object.keys(assert).join(), strict === assert.strict, typeof assert.AssertionError].join();\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("assert.mjs", getModule, false);
      expect(runNode(directory, "assert.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["assert.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("assert.mjs", getModule, true);
      const result = runCli(directory, ["assert.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "assert.mjs")));
      expect(result.status).toBe(1);
    });

    describe("throws Node's own AssertionError where an assertion fails", () => {
      const getFailures = (check: string) =>
        `import assert from "node:assert";\nconst seen = [];\nconst record = (error) => seen.push(error.name, error.code, error.message, error.generatedMessage, error.operator, error instanceof assert.AssertionError, Object.keys(error).join());\ntry { assert.strictEqual(1, 2); } catch (error) { record(error); }\ntry { assert.deepStrictEqual({ a: 1 }, { a: 2 }); } catch (error) { record(error); }\ntry { assert.ok(false, "msg"); } catch (error) { record(error); }\ntry { assert.notStrictEqual(1, 1); } catch (error) { record(error); }\ntry { assert.throws(() => {}); } catch (error) { record(error); }\nfunction check() {\n  assert.equal(1, 2);\n}\ntry { check(); } catch (error) { seen.push(error.stack.split("\\n").slice(0, 2).join("~").replace(/ \\(.*/, "")); }\nconst facts = seen.map(String).join("|").replaceAll("\\n", "~");\n${check}\n`;

      it("agrees with Node", () => {
        const directory = writeFacts("failures.mjs", getFailures, false);
        expect(runNode(directory, "failures.mjs").status).toBe(0);
        expect(getExit(runCli(directory, ["failures.mjs"]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts("failures.mjs", getFailures, true);
        const result = runCli(directory, ["failures.mjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, "failures.mjs")));
        expect(result.status).toBe(1);
      });
    });
  });

  describe("gives the global console for an import or require of node:console, as Node does", () => {
    describe.each([
      [
        "an ES module's import",
        "console.mjs",
        (check: string) =>
          `import console2, { log } from "node:console";\nconst facts = [console2 === console, log === console.log, typeof console2.warn].join();\n${check}\n`,
      ],
      [
        "a CommonJS module's require",
        "console.cjs",
        (check: string) =>
          `const console2 = require("console");\nconst facts = [console2 === console, console2.log === console.log, console2 === require("node:console")].join();\n${check}\n`,
      ],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });
  });

  describe("runs Node's own constants module, whose crypto part depends on whether crypto loaded first", () => {
    describe.each([
      [
        "an ES module's import",
        "constants.mjs",
        (check: string) =>
          `import constants from "node:constants";\nconst facts = [Object.keys(constants).length, constants.O_RDONLY, constants.SIGINT, constants.RTLD_LAZY, Object.isFrozen(constants), constants.defaultCipherList].join();\n${check}\n`,
      ],
      [
        "a CommonJS module's require after crypto's",
        "constants.cjs",
        (check: string) =>
          `const crypto = require("crypto");\nconst constants = require("constants");\nconst facts = [Object.keys(constants).length, typeof constants.defaultCipherList, typeof crypto].join();\n${check}\n`,
      ],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });
  });

  describe("runs Node's own events module", () => {
    const FACTS = `(() => {
  const seen = [];
  class Bus extends EventEmitter {}
  const bus = new Bus();
  const add = (a, b) => seen.push(a + b);
  bus.on("x", add);
  bus.prependListener("x", () => seen.push("first"));
  bus.once("x", () => seen.push("once"));
  seen.push(bus.emit("x", 1, 2), bus.emit("x", 3, 4), bus.emit("y"), bus.listenerCount("x"));
  bus.off("x", add);
  bus.on("error", (error) => seen.push(error.message));
  bus.emit("error", new Error("boom"));
  seen.push(bus.eventNames().join(), bus.rawListeners("x").length, bus.getMaxListeners(), Object.keys(bus).join());
  bus.removeAllListeners();
  seen.push(bus.eventNames().length, EventEmitter.defaultMaxListeners, typeof EventEmitter.once, bus instanceof EventEmitter);
  return seen.map(String).join("|");
})()`;
    const getModule = (check: string) =>
      `import events, { EventEmitter } from "node:events";\nimport * as namespace from "events";\nif (EventEmitter !== events || namespace.default !== events) throw new Error("events");\nconst facts = ${FACTS} + "|" + Object.keys(namespace).join();\n${check}\n`;
    const getScript = (check: string) =>
      `const EventEmitter = require("events");\nif (EventEmitter !== require("node:events").EventEmitter) throw new Error("events");\nconst facts = ${FACTS};\n${check}\n`;

    describe.each([
      ["an ES module's import", "events.mjs", getModule],
      ["a CommonJS module's require", "events.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    it("stops at an 'error' event that no listener handles", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "error.mjs"),
        'import { EventEmitter } from "node:events";\nnew EventEmitter().emit("error", new Error("boom"));\n',
      );
      expect(runNode(directory, "error.mjs").stderr).toContain("Error: boom");
      const result = runCli(directory, ["error.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run this part of Node's built-in module, which reads Node's internals",
      );
    });
  });

  describe("imports the exports that Node's modules define by getters, with the values the getters give at import, as Node does", () => {
    const getModule = (check: string) =>
      `import buffer, { INSPECT_MAX_BYTES } from "node:buffer";\nimport * as events from "events";\nimport { captureRejections, defaultMaxListeners } from "node:events";\nimport util, { debounce } from "node:util";\nimport * as named from "util";\nevents.default.defaultMaxListeners = 3;\nbuffer.INSPECT_MAX_BYTES = 7;\nconst facts = [INSPECT_MAX_BYTES, buffer.INSPECT_MAX_BYTES, captureRejections, defaultMaxListeners, events.defaultMaxListeners, events.default.defaultMaxListeners, typeof events.EventEmitterAsyncResource, typeof debounce, debounce === util.debounce, typeof named.aborted, named.aborted === util.aborted, typeof named.throttle].join();\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("getters.mjs", getModule, false);
      expect(runNode(directory, "getters.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["getters.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("getters.mjs", getModule, true);
      const result = runCli(directory, ["getters.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "getters.mjs")));
      expect(result.status).toBe(1);
    });

    it("stops at a call of a getter's function that it doesn't model", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "aborted.mjs"),
        'import { aborted } from "node:util";\naborted(new AbortController().signal, {});\n',
      );
      expect(runNode(directory, "aborted.mjs").status).toBe(0);
      const result = runCli(directory, ["aborted.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run Node's aborted, which it doesn't model yet",
      );
    });
  });

  describe("runs Node's own modules and its bindings on the globals that Node copies before the program replaces them", () => {
    describe.each([
      [
        "String.prototype.slice before a require of path",
        "slice.cjs",
        (check: string) =>
          `const original = String.prototype.slice;\nString.prototype.slice = function () { return "x"; };\nconst path = require("path");\nconst facts = [path.basename("/a/b.txt", ".txt"), path.extname("c.md")].join();\nString.prototype.slice = original;\n${check}\n`,
      ],
      [
        "TextEncoder before a require of util",
        "encoder.cjs",
        (check: string) =>
          `const Original = TextEncoder;\nglobalThis.TextEncoder = class {};\nconst util = require("util");\nconst facts = [util.TextEncoder === Original, util.TextEncoder === TextEncoder].join();\nglobalThis.TextEncoder = Original;\n${check}\n`,
      ],
      [
        "Array.prototype.filter before util.inspect",
        "inspect.cjs",
        (check: string) =>
          `const util = require("util");\nconst original = Array.prototype.filter;\nArray.prototype.filter = function () { return []; };\nconst facts = util.inspect(Object.assign([1], { a: 2 }));\nArray.prototype.filter = original;\n${check}\n`,
      ],
      [
        "String.prototype.charCodeAt before Buffer.from",
        "buffer.cjs",
        (check: string) =>
          `const { Buffer } = require("buffer");\nconst original = String.prototype.charCodeAt;\nString.prototype.charCodeAt = function () { return 65; };\nconst facts = [Buffer.from("hi").toString("hex"), Buffer.from("6869", "hex").toString()].join();\nString.prototype.charCodeAt = original;\n${check}\n`,
      ],
      [
        "String.prototype.toLowerCase before new URL",
        "url.cjs",
        (check: string) =>
          `const { URL } = require("url");\nconst original = String.prototype.toLowerCase;\nString.prototype.toLowerCase = function () { return "x"; };\nconst facts = new URL("HTTP://EXAMPLE.com/a/../b?q#h").href;\nString.prototype.toLowerCase = original;\n${check}\n`,
      ],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });
  });

  it("stops at the stack of an error that a listener of Node's events module throws", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "stack.mjs"),
      'import { EventEmitter } from "node:events";\nconst bus = new EventEmitter();\nbus.on("x", () => {\n  throw new Error("boom");\n});\nlet stack = "";\ntry {\n  bus.emit("x");\n} catch (error) {\n  stack = error.stack;\n}\nif (!stack.includes("(node:events:")) throw new Error(stack);\n',
    );
    expect(runNode(directory, "stack.mjs").status).toBe(0);
    const result = runCli(directory, ["stack.mjs"]);
    expect([0, 1]).not.toContain(result.status);
    expect(result.stdout + result.stderr).toContain(
      "tla-ts can't tell the location Node gives this file",
    );
  });

  describe("requires Node's async_hooks as Node does", () => {
    const getScript = (operator: string) =>
      `const first = require("node:async_hooks");\nconst second = process.getBuiltinModule("async_hooks");\nif ((first === second && first === require("async_hooks")) ${operator} true) throw new Error("hooks");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "hooks.cjs"), getScript("!=="));
      expect(runNode(directory, "hooks.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["hooks.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "hooks.cjs"), getScript("==="));
      const result = runCli(directory, ["hooks.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "hooks.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("requires Node's util as Node does", () => {
    const getScript = (length: number) =>
      `const util = require("util");\nif (util !== require("node:util") || util.TextEncoder !== TextEncoder) throw new Error("util");\nif (new util.TextEncoder().encode("ab").length !== ${length}) throw new Error("length");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "util.cjs"), getScript(2));
      expect(runNode(directory, "util.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["util.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "util.cjs"), getScript(3));
      const result = runCli(directory, ["util.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "util.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("imports Node's util as Node does", () => {
    const getModule = (length: number) =>
      `import util, { TextEncoder as Encoder } from "node:util";\nif (util !== process.getBuiltinModule("util") || Encoder !== TextEncoder) throw new Error("util");\nif (new util.TextEncoder().encode("ab").length !== ${length}) throw new Error("length");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "util.mjs"), getModule(2));
      expect(runNode(directory, "util.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["util.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "util.mjs"), getModule(3));
      const result = runCli(directory, ["util.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "util.mjs")));
      expect(result.status).toBe(1);
    });

    it("fails as Node does where an import of a name that it doesn't model precedes a file that isn't there", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "missing.mjs"),
        'import { promisify } from "node:util";\nimport "./absent.mjs";\nconsole.log(promisify);\n',
      );
      const node = runNode(directory, "missing.mjs");
      expect(node.stderr).toContain("ERR_MODULE_NOT_FOUND");
      expect(getExit(runCli(directory, ["missing.mjs"]))).toEqual(getExit(node));
    });

    it("stops where a program uses a name that it doesn't model", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "types.mjs"),
        'import { parseArgs } from "node:util";\nconsole.log(typeof parseArgs({ args: [] }));\n',
      );
      expect(runNode(directory, "types.mjs").status).toBe(0);
      const result = runCli(directory, ["types.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run Node's parseArgs, which it doesn't model yet",
      );
    });
  });

  describe("runs Node's own stripVTControlCharacters for an import of it from node:util", () => {
    const getModule = (check: string) =>
      `import { stripVTControlCharacters } from "node:util";\nconst facts = [stripVTControlCharacters("\\u001B[31mred\\u001B[39m"), stripVTControlCharacters("plain"), stripVTControlCharacters("\\u001B]8;;http://x\\u0007link\\u001B]8;;\\u0007"), stripVTControlCharacters("\\u009B1;2mbold"), stripVTControlCharacters.name, stripVTControlCharacters.length].join("|");\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("strip.mjs", getModule, false);
      expect(runNode(directory, "strip.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["strip.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("strip.mjs", getModule, true);
      const result = runCli(directory, ["strip.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "strip.mjs")));
      expect(result.status).toBe(1);
    });

    it("stops at an argument that Node rejects", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "strip.mjs"),
        'import { stripVTControlCharacters } from "node:util";\nstripVTControlCharacters(1);\n',
      );
      expect(runNode(directory, "strip.mjs").stderr).toContain("ERR_INVALID_ARG_TYPE");
      const result = runCli(directory, ["strip.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run a function of Node's built-in module on an argument that Node rejects",
      );
    });
  });

  describe("imports Node's modules that read the host", () => {
    const getModule = (check: string) =>
      `import fs, { readFileSync, promises } from "node:fs";\nimport * as fsp from "node:fs/promises";\nimport { performance } from "node:perf_hooks";\nimport os from "os";\nimport { Worker } from "node:worker_threads";\nimport { spawn } from "node:child_process";\nconst facts = [typeof readFileSync, typeof fs, promises === fsp.default, fs.readFileSync === readFileSync, performance === globalThis.performance, typeof os.platform, fs.lchmod === undefined, typeof Worker, fsp.readFile === promises.readFile, typeof spawn].join();\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("host.mjs", getModule, false);
      expect(runNode(directory, "host.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["host.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("host.mjs", getModule, true);
      const result = runCli(directory, ["host.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "host.mjs")));
      expect(result.status).toBe(1);
    });

    it("leaves out the names that an import of them takes only as types, as Node does", () => {
      const getTyped = (check: string) =>
        `import { readFile, type FileHandle } from "node:fs/promises";\nconst handle: FileHandle | undefined = undefined;\nconst facts = [typeof readFile, handle].join();\n${check}\n`;
      const directory = writeFacts("types.mts", getTyped, false);
      expect(runNode(directory, "types.mts").status).toBe(0);
      expect(getExit(runCli(directory, ["types.mts"]))).toEqual([0, ""]);
      const wrong = writeFacts("types.mts", getTyped, true);
      expect(getExit(runCli(wrong, ["types.mts"]))).toEqual(getExit(runNode(wrong, "types.mts")));
      expect(runCli(wrong, ["types.mts"]).status).toBe(1);
    });

    it("imports the constants of a module that reads the host, as Node does", () => {
      const getConstants = (check: string) =>
        `import { EOL, devNull } from "node:os";\nimport * as dns from "node:dns";\nconst facts = [JSON.stringify(EOL), devNull, dns.NODATA, Object.keys(dns).length].join();\n${check}\n`;
      const directory = writeFacts("constants.mjs", getConstants, false);
      expect(runNode(directory, "constants.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["constants.mjs"]))).toEqual([0, ""]);
      const wrong = writeFacts("constants.mjs", getConstants, true);
      const result = runCli(wrong, ["constants.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(wrong, "constants.mjs")));
      expect(result.status).toBe(1);
    });

    it("imports node:module, whose exports are a function, and node:tty, as Node does", () => {
      const getModules = (check: string) =>
        `import Module, { createRequire, builtinModules } from "node:module";\nimport { isatty } from "node:tty";\nconst facts = [typeof Module, typeof createRequire, Array.isArray(builtinModules), typeof isatty].join();\n${check}\n`;
      const directory = writeFacts("modules.mjs", getModules, false);
      expect(runNode(directory, "modules.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["modules.mjs"]))).toEqual([0, ""]);
      const wrong = writeFacts("modules.mjs", getModules, true);
      const result = runCli(wrong, ["modules.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(wrong, "modules.mjs")));
      expect(result.status).toBe(1);
    });
    it("imports the values of node:worker_threads that Node gives its main thread", () => {
      const getThread = (check: string) =>
        `import { parentPort, isMainThread, isInternalThread, threadId, threadName, workerData, resourceLimits, SHARE_ENV } from "node:worker_threads";\nimport * as threads from "node:worker_threads";\nconst facts = [parentPort, isMainThread, isInternalThread, threadId, JSON.stringify(threadName), workerData, JSON.stringify(resourceLimits), resourceLimits === threads.resourceLimits, SHARE_ENV === Symbol.for("nodejs.worker_threads.SHARE_ENV"), threads.parentPort].join();\n${check}\n`;
      const directory = writeFacts("thread.mjs", getThread, false);
      expect(runNode(directory, "thread.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["thread.mjs"]))).toEqual([0, ""]);
      const wrong = writeFacts("thread.mjs", getThread, true);
      const result = runCli(wrong, ["thread.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(wrong, "thread.mjs")));
      expect(result.status).toBe(1);
    });

    it("runs Node's createRequire, isBuiltin and builtinModules of node:module, and stops at the require it makes", () => {
      const getModules = (check: string) =>
        `import { createRequire, isBuiltin, builtinModules } from "node:module";\nconst load = createRequire(import.meta.url);\nconst facts = [typeof load, isBuiltin("fs"), isBuiltin("node:fs/promises"), isBuiltin("node:test"), isBuiltin("test"), isBuiltin("node:internal/url"), isBuiltin(1), builtinModules.length, builtinModules.includes("node:sea"), Object.isFrozen(builtinModules), isBuiltin.name, isBuiltin.length].join();\n${check}\n`;
      const directory = writeFacts("module.mjs", getModules, false);
      expect(runNode(directory, "module.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["module.mjs"]))).toEqual([0, ""]);
      const wrong = writeFacts("module.mjs", getModules, true);
      expect(getExit(runCli(wrong, ["module.mjs"]))).toEqual(getExit(runNode(wrong, "module.mjs")));
      writeFileSync(
        join(directory, "load.mjs"),
        'import { createRequire } from "node:module";\nconsole.log(createRequire(import.meta.url)("./module.mjs") !== undefined);\n',
      );
      const result = runCli(directory, ["load.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run Node's module.createRequire's require, which reads or changes the host",
      );
    });

    it("imports node:v8 and node:diagnostics_channel, and stops at their use", () => {
      const getModules = (check: string) =>
        `import v8 from "node:v8";\nimport { channel } from "node:diagnostics_channel";\nconst facts = [typeof v8.getHeapStatistics, typeof channel].join();\n${check}\n`;
      const directory = writeFacts("v8.mjs", getModules, false);
      expect(runNode(directory, "v8.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["v8.mjs"]))).toEqual([0, ""]);
      const wrong = writeFacts("v8.mjs", getModules, true);
      expect(getExit(runCli(wrong, ["v8.mjs"]))).toEqual(getExit(runNode(wrong, "v8.mjs")));
      writeFileSync(
        join(directory, "heap.mjs"),
        'import v8 from "node:v8";\nconsole.log(v8.getHeapStatistics().total_heap_size > 0);\n',
      );
      const result = runCli(directory, ["heap.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run Node's v8.getHeapStatistics, which reads or changes the host",
      );
    });

    it("stops where a program reads the host", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "read.mjs"),
        'import { readFileSync } from "node:fs";\nreadFileSync("read.mjs");\n',
      );
      expect(runNode(directory, "read.mjs").status).toBe(0);
      const result = runCli(directory, ["read.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run Node's fs.readFileSync, which reads or changes the host",
      );
    });
  });

  describe("imports every other module of Node that reads the host, with the data that each run shares", () => {
    const FACTS = `[fs.constants === fsp.constants, fs.constants.O_RDONLY, Object.getOwnPropertyDescriptor(fs.constants, "O_RDONLY").writable, Object.getPrototypeOf(fs.constants), http.STATUS_CODES[418], http.METHODS.join(" "), Object.isFrozen(http.METHODS), agent.Agent === http.Agent, server.STATUS_CODES === http.STATUS_CODES, test.it === test, test.test === test, test.describe === test.suite, typeof test, typeof test.mock, dns.promises === dnsPromises, typeof vm.Script, typeof cluster.fork, cluster.isPrimary, sqlite.constants.SQLITE_CHANGESET_ABORT, sqlite.DatabaseSync === sqlite.Database, http2.constants.HTTP2_HEADER_STATUS, typeof tls.connect, typeof domain.create, typeof repl.start, typeof inspector.open, typeof dgram.createSocket, typeof sea.isSea, typeof reporters.spec, typeof traceEvents.createTracing, typeof https.request, typeof childProcess.spawn].join()`;
    const MODULES = [
      ["fs", "node:fs"],
      ["fsp", "fs/promises"],
      ["http", "http"],
      ["agent", "_http_agent"],
      ["server", "node:_http_server"],
      ["test", "node:test"],
      ["dns", "dns"],
      ["dnsPromises", "node:dns/promises"],
      ["vm", "vm"],
      ["cluster", "cluster"],
      ["sqlite", "node:sqlite"],
      ["http2", "http2"],
      ["tls", "tls"],
      ["domain", "domain"],
      ["repl", "repl"],
      ["inspector", "inspector/promises"],
      ["dgram", "dgram"],
      ["sea", "node:sea"],
      ["reporters", "node:test/reporters"],
      ["traceEvents", "trace_events"],
      ["https", "https"],
      ["childProcess", "child_process"],
    ];
    const getModule = (check: string) =>
      `${MODULES.map((module) => `import ${module[0]} from "${module[1]}";\n`).join("")}const facts = ${FACTS};\n${check}\n`;
    const getScript = (check: string) =>
      `${MODULES.map((module) => `const ${module[0]} = require("${module[1]}");\n`).join("")}const facts = ${FACTS};\n${check}\n`;

    describe.each([
      ["an ES module's import", "host.mjs", getModule],
      ["a CommonJS module's require", "host.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, false);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, true);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    it("loads a package that has the name of a module that only Node's scheme names", () => {
      const getPackage = (check: string) =>
        `import test from "test";\nconst facts = [test.isPackage].join();\n${check}\n`;
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "node_modules/test"), { recursive: true });
      writeFileSync(join(directory, "node_modules/test/index.js"), "exports.isPackage = true;\n");
      writeFileSync(
        join(directory, "package.mjs"),
        getPackage('if (facts !== "true") throw new Error(facts);'),
      );
      expect(runNode(directory, "package.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["package.mjs"]))).toEqual([0, ""]);
      writeFileSync(
        join(directory, "package.mjs"),
        getPackage('if (facts !== "") throw new Error(facts);'),
      );
      const result = runCli(directory, ["package.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "package.mjs")));
      expect(result.status).toBe(1);
    });

    it.each([
      [
        'import vm from "node:vm";\nnew vm.Script("1");\n',
        "tla-ts can't run Node's vm.Script, which runs code that a string holds",
      ],
      [
        'const { test } = require("node:test");\ntest("first", () => {});\n',
        "tla-ts can't run Node's test, which times its tests with the host's clock",
      ],
      [
        'import domain from "node:domain";\ndomain.createDomain();\n',
        "tla-ts can't run Node's domain.createDomain, which changes how Node handles a program's errors",
      ],
      [
        'import { spawnSync } from "node:child_process";\nspawnSync("true");\n',
        "tla-ts can't run Node's child_process.spawnSync, which reads or changes the host",
      ],
      [
        'import { WASI } from "node:wasi";\nconsole.log(typeof WASI);\n',
        "tla-ts can't print the warning, with Node's process id, that Node prints where a program loads node:wasi",
      ],
      [
        'require("_tls_wrap");\n',
        "tla-ts can't print the warning, with Node's process id, that Node prints where a program loads node:_tls_wrap",
      ],
    ])("stops at %j", (text, message) => {
      const directory = copyFixtures("passing");
      const file = text.includes("require") ? "stop.cjs" : "stop.mjs";
      writeFileSync(join(directory, file), text);
      expect(runNode(directory, file).status).toBe(0);
      const result = runCli(directory, [file]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(message);
    });
  });

  describe("requires Node's crypto and stream as Node does", () => {
    const getScript = (type: string) =>
      `const crypto = require("crypto");\nconst stream = require("stream");\nif (crypto !== require("node:crypto") || stream !== require("node:stream")) throw new Error("same");\nif (typeof crypto !== "object" || typeof stream !== "${type}") throw new Error("type");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "streams.cjs"), getScript("function"));
      expect(runNode(directory, "streams.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["streams.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "streams.cjs"), getScript("object"));
      const result = runCli(directory, ["streams.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "streams.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("imports the Node modules that it doesn't model, and stops where the program uses them", () => {
    const getModule = (check: string) =>
      `import crypto, { createHash, constants } from "node:crypto";\nimport { Readable } from "node:stream";\nimport { pipeline } from "node:stream/promises";\nimport { createInterface } from "node:readline";\nimport { gzipSync, constants as zlibConstants } from "node:zlib";\nimport { setTimeout as delay } from "node:timers/promises";\nimport { setTimeout } from "node:timers";\nclass Markup extends Readable {}\nfunction Legacy() {}\nLegacy.prototype = Object.create(Readable.prototype);\nLegacy.prototype.constructor = Legacy;\nLegacy.prototype._read = function () {};\nconst facts = [Object.getPrototypeOf(Markup.prototype) === Readable.prototype, Legacy.prototype.constructor === Legacy, Object.keys(Legacy.prototype).join("+"), typeof Readable.prototype, typeof crypto, typeof createHash, constants.RSA_PKCS1_PADDING, typeof Readable, typeof pipeline, typeof createInterface, typeof gzipSync, zlibConstants.Z_OK, typeof delay, setTimeout === globalThis.setTimeout].join();\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("imports.mjs", getModule, false);
      expect(runNode(directory, "imports.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["imports.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("imports.mjs", getModule, true);
      const result = runCli(directory, ["imports.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "imports.mjs")));
      expect(result.status).toBe(1);
    });

    it.each([
      [
        'import { randomUUID } from "node:crypto";\nrandomUUID();',
        "crypto.randomUUID, which it doesn't model yet",
      ],
      [
        'import { Readable } from "node:stream";\nnew (class extends Readable {})();',
        "stream.Readable, which it doesn't model yet",
      ],
      [
        'import { Readable } from "node:stream";\nReadable.prototype.pipe;',
        "stream.Readable.prototype, which it doesn't model yet",
      ],
      [
        'import { constants } from "node:crypto";\nconstants.defaultCipherList;',
        "crypto.constants.defaultCipherList, which it doesn't model yet",
      ],
      [
        'import { Readable } from "node:stream";\nObject.create(Readable.prototype).readableFlowing = true;',
        "stream.Readable.prototype, which it doesn't model yet",
      ],
      [
        'import { createInterface } from "node:readline";\ncreateInterface({});',
        "readline.createInterface, which reads or changes the host",
      ],
    ])("stops at %s", (text, message) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "imports.mjs"), `${text}\n`);
      const result = runCli(directory, ["imports.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout).toContain(`tla-ts can't run Node's ${message}`);
    });
  });

  describe("makes an AsyncLocalStorage as Node does", () => {
    const getScript = (type: string) =>
      `const Storage = require("async_hooks").AsyncLocalStorage;\nconst storage = new Storage();\nif (typeof Storage !== "function" || typeof storage !== "${type}") throw new Error("type");\nif (storage === new Storage()) throw new Error("same");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "storage.cjs"), getScript("object"));
      expect(runNode(directory, "storage.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["storage.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "storage.cjs"), getScript("function"));
      const result = runCli(directory, ["storage.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "storage.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("uses AsyncResource as Node does", () => {
    const getScript = (expected: number) =>
      `const { AsyncResource } = require("async_hooks");\nif (new AsyncResource("t").runInAsyncScope(() => 2) !== ${expected}) throw new Error("ran");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "resource.cjs"), getScript(2));
      expect(runNode(directory, "resource.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["resource.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "resource.cjs"), getScript(3));
      const result = runCli(directory, ["resource.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "resource.cjs")));
      expect(result.status).toBe(1);
    });

    it("stops at an instanceof, whose answer a catch would change", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "resource.cjs"),
        'const { AsyncResource } = require("async_hooks");\nconst getAnswer = () => {\n  try {\n    return ({}) instanceof AsyncResource;\n  } catch {\n    return "threw";\n  }\n};\nif (getAnswer() !== false) throw new Error("answer");\n',
      );
      expect(runNode(directory, "resource.cjs").status).toBe(0);
      const result = runCli(directory, ["resource.cjs"]);
      expect(result.status).not.toBe(1);
      expect(result.stdout).toContain("tla-ts can't run the host's AsyncResource");
    });
  });

  it("stops at the source text of a function of the host, which a program may compare", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "text.mjs"),
      'const text = Function.prototype.toString.call(structuredClone);\nif (!text.startsWith("function structuredClone(")) throw new Error("text");\n',
    );
    expect(runNode(directory, "text.mjs").status).toBe(0);
    const result = runCli(directory, ["text.mjs"]);
    expect(result.status).not.toBe(1);
    expect(result.stdout).toContain("tla-ts can't give the source text of the host's function");
  });

  describe("checks a program within the TLA+ code that Node's default heap holds", () => {
    const getScript = (count: number, expected: number) =>
      `const values = [${Array.from({ length: count }, (_value, index) => `${index}.5`).join(", ")}];\nif (values.length !== ${expected}) throw new RangeError("length " + values.length);\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(10, 10));
      expect(runNode(directory, "values.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["values.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(10, 11));
      const result = runCli(directory, ["values.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "values.mjs")));
      expect(result.status).toBe(1);
    });

    it("stops at a program whose TLA+ code passes the bound", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(230_000, 230_000));
      expect(runNode(directory, "values.mjs").status).toBe(0);
      const result = runCli(directory, ["values.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stderr).toContain(
        "tla-ts can't check a program whose TLA+ spec has more than 55000000 characters",
      );
    });
  });

  describe("reads Node's performance as Node does", () => {
    const getScript = (kind: string) =>
      `const isClock = typeof performance === "object" && typeof performance.now === "${kind}";\nif (!isClock) throw new Error("clock");\nconst start = performance.now();\nif (typeof start !== "number") throw new Error("start");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "clock.cjs"), getScript("function"));
      expect(runNode(directory, "clock.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["clock.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "clock.cjs"), getScript("object"));
      const result = runCli(directory, ["clock.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "clock.cjs")));
      expect(result.status).toBe(1);
    });

    it("stops where the program calls now on another object, whose TypeError a catch would see", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "clock.cjs"),
        'const getAnswer = () => {\n  try {\n    return typeof performance.now.call({});\n  } catch (error) {\n    return error.name;\n  }\n};\nif (getAnswer() !== "TypeError") throw new Error("answer");\n',
      );
      expect(runNode(directory, "clock.cjs").status).toBe(0);
      const result = runCli(directory, ["clock.cjs"]);
      expect(result.status).not.toBe(1);
      expect(result.stdout).toContain("tla-ts can't run the host's performance.now");
    });

    it("accepts a program that reads the time that now gives, which is never negative", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "clock.cjs"),
        'if (performance.now() < 0) throw new Error("before");\n',
      );
      expect(runNode(directory, "clock.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["clock.cjs"]))).toEqual([0, ""]);
    });

    it("rejects a program that throws in each run the time now gives allows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "clock.cjs"),
        'if (performance.now() >= 0) throw new Error("after");\n',
      );
      const result = runCli(directory, ["clock.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "clock.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("stops a program as it loads without rerunning it for TLC's positions", () => {
    it("prints the stop and exits as TLC's rerun would", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "mark.cjs"), 'performance.mark("loaded");\n');
      expect(runNode(directory, "mark.cjs").status).toBe(0);
      const result = runCli(directory, ["mark.cjs"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "Computing initial states...\nError: The first argument of Assert evaluated to FALSE; the second argument was:\n\"tla-ts can't run the host's performance, which JS.tla leaves out\"\n0 states generated, 0 distinct states found, 0 states left on queue.\n",
      );
    });
  });

  describe("checks each file's model from the state that importing the files in order leaves", () => {
    const writeModules = (directory: string) => {
      writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      writeFileSync(
        join(directory, "counter.ts"),
        "export const state = { count: 0 };\nexport const bump = () => {\n  state.count += 1;\n  return state.count;\n};\n",
      );
      writeFileSync(
        join(directory, "first.ts"),
        'import { bump } from "./counter.ts";\nconst seen = bump();\nexport const isFirst = () => seen === 1;\n',
      );
      writeFileSync(
        join(directory, "second.ts"),
        'import { bump } from "./counter.ts";\nconst seen = bump();\nexport const isSecond = () => seen === 2;\n',
      );
      writeFileSync(
        join(directory, "replay.mjs"),
        'await import("./first.ts");\nconst second = await import("./second.ts");\nif (!second.isSecond()) throw new Error("isSecond");\n',
      );
      writeFileSync(
        join(directory, "alone.mjs"),
        'const second = await import("./second.ts");\nif (second.isSecond()) throw new Error("isSecond");\n',
      );
      return directory;
    };
    const getChecks = (output: string) =>
      output
        .split(/^Checking /m)
        .slice(1)
        .map((check) =>
          check.includes("Model checking completed. No error has been found.")
            ? "pass"
            : check.includes(`tla-ts can't check any export of ${check.split("\n")[0]}: `)
              ? "uncalled"
              : (/^Error: .*$/m.exec(check)?.[0] ?? check),
        );

    it("agrees with Node", () => {
      const directory = writeModules(copyFixtures("passing"));
      expect(runNode(directory, "replay.mjs").status).toBe(0);
      const result = runCli(directory, ["-shared", "first.ts", "second.ts"]);
      expect(getChecks(result.stdout)).toEqual(["pass", "pass"]);
      expect(result.status).toBe(0);
    });

    it.each([
      ["runs", "", ["pass", "pass", "uncalled"]],
      ["throws", 'if (seen === 3) throw new Error("shared");\n', ["pass", "fail", "uncalled"]],
    ])(
      "checks a module without calls where the shared program %s",
      (_kind, line, expected) => {
        const directory = writeModules(copyFixtures("passing"));
        writeFileSync(
          join(directory, "third.ts"),
          `import { bump } from "./counter.ts";\nconst seen = bump();\n${line}export const apply = (f: (n: number) => number) => f(seen);\n`,
        );
        const result = runCli(directory, ["-shared", "first.ts", "second.ts", "third.ts"]);
        expect(
          getChecks(result.stdout).map((check) =>
            check === "pass" || check === "uncalled" ? check : "fail",
          ),
        ).toEqual(expected);
      },
      120_000,
    );

    it("shows each file's check with the heap of a run of one file", () => {
      const directory = writeModules(copyFixtures("passing"));
      const getHeaps = (output: string) =>
        [...output.matchAll(/ with (\d+)MB heap /g)].map((match) => match[1]);
      const heap = getHeaps(runCli(directory, ["first.ts"]).stdout)[0];
      expect(heap).toBeDefined();
      expect(getHeaps(runCli(directory, ["-shared", "first.ts", "second.ts"]).stdout)).toEqual([
        heap,
        heap,
      ]);
    });

    it("prints what a file's check prints", () => {
      const directory = writeModules(copyFixtures("passing"));
      writeFileSync(
        join(directory, "thrower.ts"),
        'import { bump } from "./counter.ts";\nconst seen = bump();\nexport const check = (n: 0 | 1) => {\n  if (n === 1) throw new Error(`seen ${seen}`);\n  return true;\n};\n',
      );
      const result = runCli(directory, ["-shared", "-strictThrows", "first.ts", "thrower.ts"]);
      expect(result.stdout).toContain('"check throws: seen 2"');
    });

    it("checks each file alone without it, as Node runs it alone", () => {
      const directory = writeModules(copyFixtures("passing"));
      expect(runNode(directory, "alone.mjs").status).toBe(0);
      const result = runCli(directory, ["first.ts", "second.ts"]);
      expect(getChecks(result.stdout)).toEqual([
        "pass",
        expect.stringMatching(
          /^Error: Assumption line \d+, col \d+ to line \d+, col \d+ of module ProgramCode is false\.$/,
        ),
      ]);
    });
  });

  describe("reads each file's types in its run's program", () => {
    const getKinds = (kind: string) =>
      `declare global {\n  interface Kinds {\n    ${kind}: true;\n  }\n}\n`;
    const writeModules = (directory: string) => {
      writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      writeFileSync(
        join(directory, "a.ts"),
        `${getKinds("a")}let last: keyof Kinds | undefined = undefined;\nexport const pick = (kind: keyof Kinds) => {\n  last = kind;\n};\nexport const isA = () => last === undefined || last === "a";\n`,
      );
      writeFileSync(join(directory, "b.ts"), `${getKinds("b")}export const isB = () => true;\n`);
      writeFileSync(
        join(directory, "c.ts"),
        `import { isA } from "./a.ts";\n${getKinds("c")}export const isC = () => isA();\n`,
      );
      return directory;
    };
    const getChecks = (output: string) =>
      output
        .split(/^Checking /m)
        .slice(1)
        .map((check) =>
          check.includes("Model checking completed. No error has been found.")
            ? "pass"
            : check.includes(`tla-ts can't check any export of ${check.split("\n")[0]}: `)
              ? "uncalled"
              : (/^Error: .*$/m.exec(check)?.[0] ?? check),
        );
    const getAugmented = (output: string) =>
      [
        ...output.matchAll(
          /^tla-ts reads the types of (\S+) in a program of its own \[augmented\]/gm,
        ),
      ].map((match) => match[1]);

    it.each([[[]], [["-shared"]]])(
      "checks a file that another file augments as a run of it alone does, with %j",
      (flags) => {
        const directory = writeModules(copyFixtures("passing"));
        expect(runNode(directory, "a.ts").status).toBe(0);
        expect(runCli(directory, ["a.ts"]).stdout).toContain(
          "Model checking completed. No error has been found.",
        );
        const result = runCli(directory, [...flags, "a.ts", "b.ts"]);
        expect(getChecks(result.stdout)).toEqual(["pass", "pass"]);
        expect(getAugmented(result.stdout)).toEqual(["a.ts", "b.ts"]);
      },
      120_000,
    );

    it("compiles a project's file after a file that another file augments, with -shared", () => {
      const directory = writeModules(copyFixtures("passing"));
      writeFileSync(
        join(directory, "tsconfig.json"),
        '{"compilerOptions":{"strict":true,"module":"nodenext","allowImportingTsExtensions":true,"noEmit":true}}',
      );
      writeFileSync(
        join(directory, "sizes.ts"),
        "export const getSize = (box: { readonly size: 0 | 1 }) => box.size;\n",
      );
      expect(runNode(directory, "sizes.ts").status).toBe(0);
      const result = runCli(directory, ["-shared", "a.ts", "b.ts", "sizes.ts"]);
      expect(getChecks(result.stdout)).toEqual(["pass", "pass", "pass"]);
      expect(result.status).toBe(0);
    });

    it("reads the run's program for a file whose imports reach the augmentation", () => {
      const directory = writeModules(copyFixtures("passing"));
      const result = runCli(directory, ["a.ts", "c.ts"]);
      expect(getChecks(result.stdout)).toEqual(["pass", "pass"]);
      expect(getAugmented(result.stdout)).toEqual(["a.ts"]);
    });

    it("rejects a file whose own imports augment what it reads", () => {
      const directory = writeModules(copyFixtures("passing"));
      writeFileSync(
        join(directory, "a.ts"),
        `import "./b.ts";\n${readFileSync(join(directory, "a.ts"), "utf8")}`,
      );
      expect(runNode(directory, "a.ts").status).toBe(0);
      const result = runCli(directory, ["a.ts", "b.ts"]);
      expect(getChecks(result.stdout)).toEqual(["Error: Invariant isA is violated.", "pass"]);
      expect(getAugmented(result.stdout)).toEqual(["b.ts"]);
    });
  });

  describe("frames a file as a run of it alone does, whatever file reads its types first", () => {
    const writeModules = (directory: string, check: string) => {
      writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      writeFileSync(
        join(directory, "a.ts"),
        `type Key = "x" | "y";\nlet last: Key | undefined = undefined;\nexport const pick = (key: Key) => {\n  last = key;\n};\nexport const label = (entry: { key: "x" | "y"; [name: string]: unknown }) => {\n  last = entry.key;\n};\nexport const isPicked = () => last === undefined || ${check};\n`,
      );
      writeFileSync(
        join(directory, "b.ts"),
        'let seen: "y" | undefined = undefined;\nexport const see = (key: "y") => {\n  seen = key;\n};\nexport const isSeen = () => seen === undefined || seen === "y";\n',
      );
      return directory;
    };
    const getOutput = (stdout: string) =>
      (stdout.split("Checking a.ts\n").at(-1) ?? "")
        .replace(/\[pid: \d+\]/g, "")
        .replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, "")
        .replace(/Finished in \S+/g, "");
    const options = ["-noGenerateSpecTE", "-seed", "1", "-fp", "1", "-frame"];

    it.each([
      [
        'last === "x" || last === "y"',
        "Model checking completed. No error has been found.",
        "false",
      ],
      ['last === "x"', "Error: Invariant isPicked is violated.", "true"],
    ])(
      "prints a.ts where it checks %s",
      (check, verdict, isViolated) => {
        const directory = writeModules(copyFixtures("passing"), check);
        const alone = runCli(directory, [...options, "a.ts"]);
        expect(alone.stdout).toContain('Next == \\E key \\in ({"x", "y"}) : pick(key)');
        expect(alone.stdout).toContain(
          'tla-ts calls no label: its parameter entry takes values it can\'t list: { [name: string]: unknown; key: "x" | "y"; } isn\'t finite',
        );
        expect(alone.stdout).toContain(verdict);
        expect(isViolatedInNode(directory, "a.ts", 1, alone.stdout)).toBe(isViolated);
        const after = runCli(directory, [...options, "b.ts", "a.ts"]);
        expect(after.stdout).toContain("Checking a.ts\n");
        expect(getOutput(after.stdout)).toBe(getOutput(alone.stdout));
      },
      120_000,
    );

    it("prints the fields of a record of a mapped type by their names", () => {
      const directory = writeModules(copyFixtures("passing"), 'last === "x"');
      writeFileSync(
        join(directory, "a.ts"),
        'type Key = "x" | "y";\nlet last: Record<Key, boolean> | undefined = undefined;\nexport const set = (flags: Record<Key, boolean>) => {\n  last = flags;\n};\nexport const isSet = () => last === undefined || typeof last.x === "boolean";\n',
      );
      const alone = runCli(directory, [...options, "a.ts"]);
      expect(alone.stdout).toContain(
        "Next == \\E flags \\in [x : (BOOLEAN), y : (BOOLEAN)] : set(flags)",
      );
      expect(alone.stdout).toContain("Model checking completed. No error has been found.");
      const after = runCli(directory, [...options, "b.ts", "a.ts"]);
      expect(getOutput(after.stdout)).toBe(getOutput(alone.stdout));
    });

    it.each([
      ['{ fruit: "pear" } | { fruit: "apple" }', '"pear"', '"apple"'],
      ['{ fruit: "apple" } | { fruit: "pear" }', '"apple"', '"pear"'],
    ])(
      "enumerates the union %s in the order that a.ts writes it",
      (union, first, second) => {
        const directory = writeModules(copyFixtures("passing"), 'last === "x"');
        writeFileSync(
          join(directory, "a.ts"),
          `type Order = ${union};\nlet last: Order | undefined = undefined;\nexport const order = (next: Order) => {\n  last = next;\n};\nexport const isUnset = () => last === undefined;\n`,
        );
        const alone = runCli(directory, [...options, "a.ts"]);
        expect(alone.stdout).toContain(
          `Next == \\E next \\in ([fruit : ({${first}})]) \\cup ([fruit : ({${second}})]) : order(next)`,
        );
        expect(alone.stdout).toContain("Error: Invariant isUnset is violated.");
        expect(alone.stdout).toContain(`State 2: <order([fruit |-> ${first}])`);
        const after = runCli(directory, [...options, "b.ts", "a.ts"]);
        expect(getOutput(after.stdout)).toBe(getOutput(alone.stdout));
      },
      120_000,
    );
  });

  it("parses a large JSON array within a small heap", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "large.js"),
      'var body = "0,";\nfor (var i = 0; i < 18; i++) body = body + body;\nvar parsed = JSON.parse("[" + body + "0]");\nif (parsed.length !== Math.pow(2, 18) + 1) throw new Error("length " + parsed.length);\n',
    );
    const run = spawnSync(process.execPath, ["--max-old-space-size=448", DIST_CLI, "large.js"], {
      cwd: directory,
      encoding: "utf8",
    });
    expect(getExit(run)).toEqual([0, ""]);
  });

  describe.each(["cjs", "mjs"])(
    "runs a .%s file of thousands of function declarations as Node does",
    (extension) => {
      const getScript = (expected: number) =>
        `${Array.from({ length: 3000 }, (_value, index) => `function f${index}() {\n  return ${index};\n}`).join("\n")}\nconst total = f0() + f1499() + f2999();\nif (total !== ${expected}) throw new RangeError("total " + total);\n`;

      it("agrees with Node", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, `many.${extension}`), getScript(4498));
        expect(runNode(directory, `many.${extension}`).status).toBe(0);
        expect(getExit(runCli(directory, [`many.${extension}`]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, `many.${extension}`), getScript(4499));
        const result = runCli(directory, [`many.${extension}`]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, `many.${extension}`)));
        expect(result.status).toBe(1);
      });
    },
  );
});
