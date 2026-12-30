import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vite-plus/test";
import { compile } from "../../src/compile";
import { DIST_CLI } from "./cli-harness";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const checkProgram = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), `import { TLA } from "tla";\n${source}`);
  const result = runCli(directory, ["-workers", "1", "model.ts"]);
  return { status: result.status, output: result.stdout + result.stderr };
};

const BOX =
  "class Box { #size = 0; put(size) { this.#size = size; } get() { return this.#size; } }";

const STAMP = `class Same { constructor(value) { return value; } }
class Stamp extends Same { #size = 0; static put(item, size) { item.#size = size; } static get(item) { return item.#size; } }
const write = (item, size) => Stamp.put(item, size);`;

describe("TLA.eq, TLA.unchanged and pre see the data that an object hides", () => {
  it.each([
    [
      "a private field",
      `${BOX}
const make = () => new Box();
const write = (box, size) => box.put(size);
const read = (box) => box.get();`,
    ],
    [
      "a private field that has the name of the base class's",
      `${BOX}
class Pair extends Box { #size = 7; other() { return this.#size; } }
const make = () => new Pair();
const write = (pair, size) => pair.put(size);
const read = (pair) => (pair.other() === 7 ? pair.get() : 0);`,
    ],
    [
      "private fields that form a cycle",
      `class Ring { #next = this; size = 0; add(next) { next.#next = this.#next; this.#next = next; } next() { return this.#next; } }
const make = () => { const ring = new Ring(); ring.add(new Ring()); return ring; };
const write = (ring, size) => { ring.next().size = size; };
const read = (ring) => (ring.next().next() === ring ? ring.next().size : 0);`,
    ],
    [
      "an object behind a private and a public field",
      `class Both { #hidden = { size: 0 }; shown = this.#hidden; get() { return this.#hidden; } }
const make = () => new Both();
const write = (both, size) => { both.get().size = size; };
const read = (both) => (both.get() === both.shown ? both.shown.size : 0);`,
    ],
    [
      "a private field that a class adds to a plain object",
      `${STAMP}
const make = () => new Stamp({ shown: 1 });
const read = (item) => (item.shown === 1 ? Stamp.get(item) : 0);`,
    ],
    [
      "a private field that a class adds to a list",
      `${STAMP}
const make = () => new Stamp([1]);
const read = (item) => (item.length === 1 ? Stamp.get(item) : 0);`,
    ],
    [
      "a private field of a Map",
      `class Named extends Map { #size = 0; put(size) { this.#size = size; } name() { return this.#size; } }
const make = () => new Named([["key", 1]]);
const write = (map, size) => map.put(size);
const read = (map) => (map.get("key") === 1 ? map.name() : 0);`,
    ],
    [
      "a private field of an Array",
      `class Named extends Array { #size = 0; put(size) { this.#size = size; } name() { return this.#size; } }
const make = () => Named.of("key", 1);
const write = (list, size) => list.put(size);
const read = (list) => (list.length === 2 ? list.name() : 0);`,
    ],
    [
      "a private field of a Date",
      `class Named extends Date { #size = 0; put(size) { this.#size = size; } name() { return this.#size; } }
const make = () => new Named(5);
const write = (date, size) => date.put(size);
const read = (date) => (date.getTime() === 5 ? date.name() : 0);`,
    ],
    [
      "the bytes of an ArrayBuffer",
      `const make = () => new ArrayBuffer(2);
const write = (buffer, size) => { new Uint8Array(buffer)[1] = size; };
const read = (buffer) => new Uint8Array(buffer)[1];`,
    ],
    [
      "the bytes of a DataView",
      `const make = () => new DataView(new ArrayBuffer(2));
const write = (view, size) => view.setUint8(1, size);
const read = (view) => view.getUint8(1);`,
    ],
    [
      "the bytes of a typed array",
      `const make = () => new Uint8Array(2);
const write = (bytes, size) => { bytes[1] = size; };
const read = (bytes) => bytes.at(1);`,
    ],
    [
      "the address of a URL",
      `const make = () => new URL("http://a/");
const write = (url, size) => { url.pathname = String(size); };
const read = (url) => Number(url.pathname.slice(1));`,
    ],
    [
      "the parameters of a URL",
      `const make = () => new URL("http://a/");
const write = (url, size) => url.searchParams.set("size", String(size));
const read = (url) => Number(url.search.slice(6));`,
    ],
    [
      "URLSearchParams",
      `const make = () => new URLSearchParams("name=1");
const write = (params, size) => params.set("size", String(size));
const read = (params) => Number(params.get("size"));`,
    ],
    [
      "Headers",
      `const make = () => new Headers({ name: "1" });
const write = (headers, size) => headers.set("size", String(size));
const read = (headers) => Number(headers.get("size"));`,
    ],
  ])("in %s", (_title, declarations) => {
    const source = `${declarations}
const build = (size) => { const value = make(); write(value, size); return value; };`;
    expect(
      runInNewContext(`${source}\n[read(build(1)), read(build(2))]`, {
        Headers,
        URL,
        URLSearchParams,
      }),
    ).toEqual([1, 2]);
    const result = checkProgram(`${source}
const held = build(1);
export const change = (size: 1 | 2) => { const before = read(held); write(held, size); return before; };
TLA.contract(change, ({ args, exit, pre }) =>
  exit.ok &&
  exit.value === read(pre(() => held)) &&
  read(held) === args[0] &&
  TLA.unchanged(() => held) === (exit.value === args[0]));
export const isSame = TLA.forall((size: 1 | 2) => TLA.eq(build(1), build(size)) === (size === 1));
`);
    expect(result.output).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "private methods, private accessors and private static fields",
      `class Tool {
  static #count = 0;
  #run() { return 1; }
  get #size() { return 2; }
  constructor() { Tool.#count = 1 - Tool.#count; }
  use() { return Tool.#count + this.#run() + this.#size; }
}
const isAlike = () => TLA.eq(new Tool(), new Tool());`,
    ],
    [
      "the URL that parameters belong to",
      `const url = new URL("http://a/?size=1");
const isAlike = () =>
  TLA.eq(url.searchParams, new URL("http://b/?size=1").searchParams) &&
  TLA.eq(url.searchParams, new URLSearchParams("size=1"));`,
    ],
    [
      "the order in which Headers got their names",
      `const isAlike = () =>
  TLA.eq(new Headers([["b", "1"], ["A", "2"]]), new Headers([["a", "2"], ["b", "1"]]));`,
    ],
    [
      "bytes of a buffer that a typed array doesn't show",
      `const buffer = new Uint8Array([1, 2]).buffer;
const isAlike = () => TLA.eq(new Uint8Array(buffer, 0, 1), new Uint8Array([1]));`,
    ],
  ])("leaves out %s", (_title, declarations) => {
    const result = checkProgram(`${declarations}
export const isRight = TLA.invariant(isAlike);
export const idle = () => {};
`);
    expect(result.output).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "an object without the private field of the other",
      `class Same { constructor(value) { return value; } }
class Stamp extends Same { #size; constructor(value, size) { super(value); this.#size = size; } }
class Item {}
const stamp = (size) => { const item = new Item(); new Stamp(item, size); return item; };
const isAlike = () =>
  TLA.eq(new Item(), stamp(1)) || TLA.eq(stamp(1), new Item()) || TLA.eq(stamp(1), stamp(2));`,
    ],
    [
      "a plain object without the private field of the other",
      `${STAMP}
const stamp = (item, size) => { new Stamp(item); Stamp.put(item, size); return item; };
const isAlike = () =>
  TLA.eq({}, stamp({}, 0)) || TLA.eq(stamp([], 0), []) || TLA.eq([{}], [stamp({}, 0)]) ||
  TLA.eq(stamp(new Proxy({}, {}), 1), stamp(new Proxy({}, {}), 2));`,
    ],
    [
      "DataViews of other parts of a buffer",
      `const buffer = new ArrayBuffer(4);
const isAlike = () =>
  TLA.eq(new DataView(buffer, 1, 1), new DataView(buffer, 2, 1)) ||
  TLA.eq(new DataView(buffer, 0, 1), new DataView(buffer, 0, 2));`,
    ],
    [
      "buffers that can grow or that lost their bytes",
      `const lost = new ArrayBuffer(2);
lost.transfer();
const isAlike = () =>
  TLA.eq(new ArrayBuffer(0), new ArrayBuffer(0, { maxByteLength: 2 })) ||
  TLA.eq(new ArrayBuffer(0), lost);`,
    ],
    [
      "Headers with two cookies and with one",
      `const isAlike = () =>
  TLA.eq(
    new Headers([["set-cookie", "a"], ["set-cookie", "b"]]),
    new Headers([["set-cookie", "a, b"]]),
  );`,
    ],
    [
      "events that differ in more than their times",
      `const isAlike = () => TLA.eq(new Event("open"), new Event("open", { cancelable: true }));`,
    ],
    [
      "buffers with uninitialized bytes that differ in another byte",
      `const fill = (size) => { const bytes = Buffer.allocUnsafeSlow(100); bytes[99] = size; return bytes.buffer; };
const isAlike = () => TLA.eq(fill(1), fill(2));`,
    ],
  ])("tells apart %s", (_title, declarations) => {
    const result = checkProgram(`${declarations}
export const isRight = TLA.invariant(() => !isAlike());
export const idle = () => {};
`);
    expect(result.output).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "only the times of two events",
      `TLA.eq(new Event("open"), new Event("open"))`,
      "tla-ts can't tell which way a comparison of times the host's clock gives goes",
    ],
    [
      "only the uninitialized bytes of two buffers",
      `TLA.eq(Buffer.allocUnsafeSlow(100).buffer, Buffer.allocUnsafeSlow(100).buffer)`,
      "tla-ts can't read a byte of uninitialized Buffer memory",
    ],
  ])("stops when %s decide", (_title, comparison, message) => {
    const result = checkProgram(`export const isRight = TLA.invariant(() => ${comparison});
export const idle = () => {};
`);
    expect(result.output).toContain(message);
    expect(result.status).toBe(75);
  });

  it.each(["off", "differential"])("agrees with the step engine %s", (mode) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.ts"),
      `import { TLA } from "tla";
${STAMP}
class Point { x = 1; }
const stamp = (item, size) => { new Stamp(item); write(item, size); return item; };
const pairs = [
  [{}, {}], [[1], [1]], [new Point(), new Point()], [stamp({}, 1), stamp({}, 1)],
  [{}, stamp({}, 1)], [stamp({}, 1), {}], [stamp({}, 1), stamp({}, 2)], [[], stamp([], 1)],
];
export const isRight = TLA.invariant(
  () => pairs.map((pair) => TLA.eq(pair[0], pair[1])).join() ===
    "true,true,true,true,false,false,false,false",
);
export const idle = () => {};
`,
    );
    const result = spawnSync(process.execPath, [DIST_CLI, "-workers", "1", "model.ts"], {
      cwd: directory,
      encoding: "utf8",
      env: { ...process.env, TLA_TS_STEP_ENGINE: mode },
    });
    expect(result.stdout).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it("takes both ways when a step compares two events", () => {
    const result = checkProgram(`let isSame: boolean | undefined;
export const compare = () => { isSame = TLA.eq(new Event("open"), new Event("open")); };
export const isOpen = TLA.invariant(() => isSame === undefined);
`);
    expect(result.output).toContain("Error: Invariant isOpen is violated");
    expect(result.status).toBe(12);
  });

  it("builds no process object to compare two instances", async () => {
    const getCode = async (statement: string) => {
      const spec = await compile({
        fileName: "model.ts",
        source: `import { TLA } from "tla";
class Point { x = 0; }
const read = () => new Point().x;
${statement}
export const idle = () => {};
`,
      });
      return spec.loadModule("ProgramCode");
    };
    const processObject = 'kind |-> "process"';
    expect(await getCode("TLA.contract(read, (call) => call.exit.ok);")).toContain(processObject);
    expect(
      await getCode(
        "export const isRight = TLA.invariant(() => TLA.eq(new Point(), new Point()));",
      ),
    ).not.toContain(processObject);
  });
});
