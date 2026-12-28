import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";

const DIRECTORY = mkdtempSync(join(tmpdir(), "tla-ts-cli-builtins-"));
afterAll(() => rmSync(DIRECTORY, { recursive: true, force: true }));

describe("the Node modules a TLA+ check loads", () => {
  it("leaves out worker_threads and perf_hooks", () => {
    writeFileSync(
      join(DIRECTORY, "Flip.tla"),
      "---- MODULE Flip ----\nVARIABLE x\nInit == x = TRUE\nNext == x' = ~x\n====\n",
    );
    writeFileSync(join(DIRECTORY, "Flip.cfg"), "INIT Init\nNEXT Next\n");
    writeFileSync(
      join(DIRECTORY, "loaded.mjs"),
      'process.on("exit", () => process.stderr.write(`\\nLOADED ${JSON.stringify(process.moduleLoadList)}\\n`));\n',
    );
    const result = spawnSync(
      process.execPath,
      ["--import", "./loaded.mjs", DIST_CLI, "-config", "Flip.cfg", "Flip.tla"],
      { cwd: DIRECTORY, encoding: "utf8" },
    );
    const line = result.stderr.split("\n").find((text) => text.startsWith("LOADED "));
    const loaded: string[] = JSON.parse(line?.slice("LOADED ".length) ?? "[]");
    expect([result.status, loaded.length > 0]).toEqual([0, true]);
    expect(
      loaded.filter(
        (entry) => entry === "NativeModule worker_threads" || entry === "NativeModule perf_hooks",
      ),
    ).toEqual([]);
  });
});

describe("Node's buffer module in a TypeScript check", () => {
  it("runs a source that reads the BigInt primordial, as Node reads it before 26.15.1", () => {
    writeFileSync(
      join(DIRECTORY, "bigint.mjs"),
      `const natives = process.binding("natives");
const source = natives["internal/buffer"].replace("const {", "const {\\n  BigInt,");
process.binding = () => ({ ...natives, "internal/buffer": source });
`,
    );
    writeFileSync(
      join(DIRECTORY, "encode.ts"),
      `let text = "";
export const encode = () => {
  text = Buffer.from("hi").toString("hex");
};
export const isEncoded = () => text === "" || text === "6869";
`,
    );
    const result = spawnSync(
      process.execPath,
      ["--no-deprecation", "--import", "./bigint.mjs", DIST_CLI, "encode.ts"],
      { cwd: DIRECTORY, encoding: "utf8" },
    );
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
  });
});

describe("Node's buffer module in a check on another release of Node", () => {
  const run = (version: string, lengths: string) => {
    writeFileSync(
      join(DIRECTORY, "release.mjs"),
      `Object.defineProperty(process, "versions", { value: { ...process.versions, node: "${version}" } });\n`,
    );
    writeFileSync(
      join(DIRECTORY, "release.cjs"),
      `const found = [Buffer.from("a\\u{1f600}a", "base64").length, Buffer.from("ab", "utf16le").indexOf("a", 1, "utf16le")].join();\nexports.isFound = () => found === "${lengths}";\n`,
    );
    return spawnSync(
      process.execPath,
      ["--no-deprecation", "--import", "./release.mjs", DIST_CLI, "release.cjs"],
      { cwd: DIRECTORY, encoding: "utf8" },
    );
  };

  it.each([
    ["26.10.0", "0,0"],
    ["26.14.0", "0,-1"],
    ["26.15.0", "1,-1"],
  ])("decodes and searches on %s as that release does", (version, lengths) => {
    expect(run(version, lengths).status).toBe(0);
    expect(run(version, "1,0").status).toBe(12);
  });

  it.each(["22.24.0", "24.24.0"])("stops by name on %s", (version) => {
    const result = run(version, "0,0");
    expect(result.status).toBe(75);
    expect(result.stdout).toContain("tla-ts can't run Node's buffer, which it doesn't model yet");
  });
});

describe("a name of node:http that only some releases of Node have", () => {
  it.each([
    ["with it", "http.isValidHeaderName ??= () => true;", true],
    ["without it", "delete http.isValidHeaderName;", false],
  ])("is answered on a release %s as that release does", (_title, edit, isFound) => {
    writeFileSync(join(DIRECTORY, "named.mjs"), `import http from "node:http";\n${edit}\n`);
    const run = (isExpected: boolean) => {
      writeFileSync(
        join(DIRECTORY, "naming.cjs"),
        `const http = require("http");\nconst found = "isValidHeaderName" in http && typeof http.isValidHeaderName === "function";\nexports.isRight = () => found === ${isExpected};\n`,
      );
      return spawnSync(process.execPath, ["--import", "./named.mjs", DIST_CLI, "naming.cjs"], {
        cwd: DIRECTORY,
        encoding: "utf8",
      }).status;
    };
    expect([run(isFound), run(!isFound)]).toEqual([0, 12]);
  });
});

describe("a built-in module that needs a newer release of Node", () => {
  const run = (version: string, program: string, ...options: string[]) => {
    writeFileSync(
      join(DIRECTORY, "needed.mjs"),
      `Object.defineProperty(process, "versions", { value: { ...process.versions, node: "${version}" } });\n`,
    );
    writeFileSync(
      join(DIRECTORY, "needing.mjs"),
      `${program}\nexport const isText = () => typeof text === "string";\n`,
    );
    return spawnSync(
      process.execPath,
      ["--no-deprecation", "--import", "./needed.mjs", DIST_CLI, ...options, "needing.mjs"],
      { cwd: DIRECTORY, encoding: "utf8" },
    );
  };
  const HASH = `import { createHash } from "node:crypto";\nconst text = createHash("md5").update("a").digest("hex");`;
  const PARSE = `import { parseArgs } from "node:util";\nconst text = String(parseArgs({ args: [] }));`;

  it.each([
    ["24.24.0", `const text = Buffer.from("a").toString();`, "buffer", "26.1"],
    [
      "24.24.0",
      `import { format } from "node:util";\nconst text = format("a");`,
      "util.format",
      "26",
    ],
    [
      "24.24.0",
      `import { PassThrough } from "node:stream";\nconst text = String(new PassThrough().readable);`,
      "stream.PassThrough",
      "26",
    ],
    ["24.24.0", HASH, "crypto.createHash", "26.11"],
    ["26.10.0", HASH, "crypto.createHash", "26.11"],
    [
      "24.24.0",
      `import { crc32 } from "node:zlib";\nconst text = String(crc32("a"));`,
      "zlib.crc32",
      "26",
    ],
    [
      "24.24.0",
      `import { brotliCompressSync } from "node:zlib";\nconst text = String(brotliCompressSync("a"));`,
      "zlib.brotliCompressSync",
      "26",
    ],
  ])("on %s, names the release after the stop", (version, program, name, release) => {
    const result = run(version, program);
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      `"tla-ts can't run Node's ${name}, which it doesn't model yet (use Node ${release} or later)"`,
    );
  });

  it("names the release in the messages of -tool", () => {
    expect(run("24.24.0", HASH, "-tool").stdout).toContain(
      "crypto.createHash, which it doesn't model yet (use Node 26.11 or later)",
    );
  });

  it("on 24.24.0, promises no release for Zstandard", () => {
    const program = `import { zstdCompressSync } from "node:zlib";\nconst text = String(zstdCompressSync("a"));`;
    expect(run("24.24.0", program).stdout).toContain(
      `"tla-ts can't run Node's zlib.zstdCompressSync, which it doesn't model yet"`,
    );
  });

  it.each(["24.24.0", "26.15.1"])("on %s, promises no release for util.parseArgs", (version) => {
    expect(run(version, PARSE).stdout).toContain(
      `"tla-ts can't run Node's util.parseArgs, which it doesn't model yet"`,
    );
  });
});

const runOlder = (id: string, edits: readonly (readonly [string, string])[], program: string) => {
  const source: unknown = Reflect.get(
    Object(Reflect.apply(Reflect.get(process, "binding"), process, ["natives"])),
    id,
  );
  const older = edits.reduce((text, edit) => {
    expect(text).toContain(edit[0]);
    return text.replace(edit[0], () => edit[1]);
  }, String(source));
  writeFileSync(
    join(DIRECTORY, "older.mjs"),
    `const natives = process.binding("natives");\nprocess.binding = () => ({ ...natives, ${JSON.stringify(id)}: ${JSON.stringify(older)} });\n`,
  );
  writeFileSync(join(DIRECTORY, "older.cjs"), program);
  return spawnSync(
    process.execPath,
    ["--no-deprecation", "--import", "./older.mjs", DIST_CLI, "older.cjs"],
    { cwd: DIRECTORY, encoding: "utf8" },
  );
};

describe("Node's buffer module in a check on a release before Node 26.8.0", () => {
  const runPooled = (program: string) =>
    runOlder(
      "buffer",
      [
        ["poolBase, ", ""],
        ["createUnsafeAlignedBuffer(poolSize, kPoolAlignment)", "createUnsafeBuffer(poolSize)"],
        ["  poolBase = TypedArrayPrototypeGetByteOffset(allocBuffer);\n", ""],
        [
          "  poolOffset = (poolOffset + alignment - 1) & ~(alignment - 1);\n  if (size > (poolSize - poolOffset))\n    createPool();\n  const b = new FastBuffer(allocPool, poolBase + poolOffset, size);\n  poolOffset += size;\n  alignPool();\n  return b;\n",
          "  return createUnsafeAlignedBuffer(size, alignment);\n",
        ],
        ["poolBase + ", ""],
        ["poolBase + ", ""],
        ["poolBase + ", ""],
      ],
      program,
    );

  it("keeps the pool out of the state", () => {
    const result = runPooled(
      `let size = 0;\nexports.read = () => {\n  size = Buffer.from("abc").length + Buffer.from([1]).length + Buffer.allocUnsafe(2).length;\n};\n`,
    );
    expect(result.stdout).toContain(" 2 distinct states found");
    expect(result.status).toBe(0);
  });

  it.each([
    ["abc", 0],
    ["abd", 12],
  ])("makes a Buffer in an invariant that expects %s", (expected, status) => {
    const result = runPooled(
      `let count = 0;\nexports.add = () => {\n  if (count < 2) count++;\n};\nexports.isRight = () => Buffer.concat([Buffer.from("ab"), Buffer.from([99])]).toString() === "${expected}";\n`,
    );
    expect(result.status).toBe(status);
  });
});

describe("Node's util module in a check on an older release of Node 26", () => {
  const runInspect = (use: string) =>
    runOlder(
      "internal/util/inspect",
      [
        [
          "internalUrl.isURLInstance(value) && typeof value.href === 'string'",
          "typeof value.href === 'string' && value instanceof internalUrl.URL",
        ],
        ["const {\n  hexSlice,\n} = require('internal/buffer');\n", "let hexSlice;\n"],
        [
          "function formatArrayBuffer(ctx, value) {\n",
          "function formatArrayBuffer(ctx, value) {\n  if (hexSlice === undefined) hexSlice = uncurryThis(require('buffer').Buffer.prototype.hexSlice);\n",
        ],
        ["const {\n", "const {\n  uncurryThis,\n"],
      ],
      `const { inspect } = require("util");\nclass Link {\n  constructor(href) {\n    this.href = href;\n  }\n}\nlet text = "";\ntry {\n  text = inspect(${use});\n} catch {}\nexports.isInspected = () => text === "Link { href: 'b' }";\n`,
    );

  it("inspects a class with a string href, as Node does before 26.14.0", () => {
    expect(runInspect('new Link("b")').status).toBe(0);
    expect(runInspect('new Link("c")').status).toBe(12);
  });

  it.each([
    ["new ArrayBuffer(1)", "tla-ts can't run Node's util.inspect of an ArrayBuffer"],
    ['new BroadcastChannel("news")', "tla-ts can't run the host's BroadcastChannel"],
  ])("stops at an inspected %s", (use, stop) => {
    const result = runInspect(use);
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(stop);
  });

  it("tells a DataView from other values, as Node does in 26.0.0", () => {
    const result = runOlder(
      "internal/util/types",
      [
        ["function isDataView(value) {", "function isOther(value) {"],
        ["  isDataView,\n", ""],
      ],
      `const { inspect, types } = require("util");\nconst values = [new DataView(new ArrayBuffer(1)), new Uint8Array(1), {}].map(types.isDataView).join();\nexports.isTold = () => values === "true,false,false" && inspect({ a: [1] }) === "{ a: [ 1 ] }" && Object.keys(types)[5] === "isDataView";\n`,
    );
    expect(result.status).toBe(0);
  });
});
