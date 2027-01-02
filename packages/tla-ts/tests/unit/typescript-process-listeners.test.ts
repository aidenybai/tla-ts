import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const LAW = "export const holds = TLA.forall((step: 0 | 1) => Math.max(step, 0) < 2);";
const CHANGE = "() => { (Math as any).max = () => 5; }";
const LOG = '() => { console.log("done"); }';

const getVerdict = (program: string) => {
  const source = desugar(`import { TLA } from "tla";\n${program}\n`, "main.ts", "prove");
  try {
    const spec = compileSymbolicProofSpec({
      source,
      fileName: join(import.meta.dirname, "main.ts"),
    });
    return /holds ==\s+TRUE\n/.test(spec.source) ? "proved" : "unproved";
  } catch (error) {
    return error instanceof Error ? error.message.replace(/^\S+ /, "") : "unknown";
  }
};

const createLoad = (body: string, setup = "") =>
  `${setup}\nexport const load = (size: number): number => { ${body} return size; };\n${LAW}`;

describe("laws beside an export that gives process a function", () => {
  const forms: [string, string, string][] = [
    ["on", '(process as any).on("pad", FN); (process as any).emit("pad");', ""],
    ["once", '(process as any).once("pad", FN); (process as any).emit("pad");', ""],
    ["addListener", '(process as any).addListener("pad", FN); (process as any).emit("pad");', ""],
    [
      "prependListener",
      '(process as any).prependListener("pad", FN); (process as any).emit("pad");',
      "",
    ],
    [
      "prependOnceListener",
      '(process as any).prependOnceListener("pad", FN); (process as any).emit("pad");',
      "",
    ],
    ["newListener", 'process.on("newListener", FN); process.on("exit", () => {});', ""],
    ["a warning", 'process.on("warning", FN); process.emitWarning("x");', ""],
    ["listeners", '(process as any).on("pad", FN); (process as any).listeners("pad")[0]();', ""],
    [
      "rawListeners",
      '(process as any).on("pad", FN); (process as any).rawListeners("pad")[0]();',
      "",
    ],
    ["the end of the program", 'process.on("exit", FN);', ""],
    ["a loop", 'for (const name of ["SIGINT", "SIGTERM"]) process.on(name, FN);', ""],
    ["another name", 'host.on("exit", FN);', "const host: any = process;"],
    ["a parameter", "listen(process);", 'const listen = (host: any) => { host.on("exit", FN); };'],
    ["a field", 'hosts.main.on("exit", FN);', "const hosts: any = { main: process };"],
    ["globalThis", '(globalThis as any).process.on("exit", FN);', ""],
    ["an import", 'host.on("exit", FN);', 'import host from "node:process";'],
    ["call", 'process.on.call(process, "exit", FN);', ""],
  ];

  it.each(forms)("read the function that it gives through %s", (_name, body, setup) => {
    const create = (given: string) =>
      getVerdict(createLoad(body.replace("FN", given), setup.replace("FN", given)));
    expect(create(CHANGE)).toContain("can't prove a call of the host's");
    expect(create(LOG)).toBe("proved");
  });

  it.each([
    ["sets a variable", 'process.once("SIGTERM", () => { isClosing = true; });'],
    ["ends the program", 'process.on("uncaughtException", () => { process.exit(1); });'],
    ["is declared", 'process.on("SIGINT", close);'],
    ["is taken off again", 'process.on("exit", close); process.off("exit", close);'],
    ["it gives by one of two names", 'process[size > 0 ? "on" : "off"]("exit", close);'],
    ["a check guards", 'if (navigator.hardwareConcurrency > 2) process.on("exit", close);'],
  ])("prove them beside a function that %s", (_name, body) => {
    const setup = "let isClosing = false; const close = (): void => { isClosing = true; };";
    expect(getVerdict(createLoad(body, setup))).toBe("proved");
  });
});

describe("laws beside an export that holds process", () => {
  const RUN = '.runInThisContext("Math.max = () => 5");';

  const HOST = "const host: any = process;";

  it.each([
    ["by its name", `host.getBuiltinModule("vm")${RUN}`],
    ["by a joined name", `host["getBuiltin" + "Module"]("vm")${RUN}`],
    ["by an unknown name", `host[["getBuiltin", "Module"].join("")]("vm")${RUN}`],
    [
      "by a name that only its type shows",
      `const part = "Module"; host[\`getBuiltin\${part}\` as const]("vm")${RUN}`,
    ],
    ["by Reflect.get", `Reflect.get(host, ["getBuiltin", "Module"].join(""))("vm")${RUN}`],
    ["from its values", `(Object.values(host) as any[]).at(-1)("vm")${RUN}`],
    ["from its entries", `(Object.entries(host) as any[]).at(-1)[1]("vm")${RUN}`],
    ["by a callback", `([host].map(Object.values) as any[])[0].at(-1)("vm")${RUN}`],
    [
      "by a computed pattern",
      `const { [["getBuiltin", "Module"].join("")]: take } = host; take("vm")${RUN}`,
    ],
    ["from a table", `(host as Record<string, any>)[String(size)]("vm")${RUN}`],
    [
      "through a type parameter",
      `const pick = <T,>(held: T, key: keyof T): any => held[key]; pick(host, "on" as never)("vm")${RUN}`,
    ],
    ["from the main module", `host.mainModule.constructor._load("vm")${RUN}`],
  ])("refuse them where it takes another member %s", (_name, body) => {
    expect(getVerdict(createLoad(body, HOST))).toContain("can't prove");
  });

  it.each([
    ["another name of Object.values", "const list: any = Object.values;", "list(host)"],
    [
      "a table with Object.values",
      "const tools: any = { list: Object.values };",
      "tools.list(host)",
    ],
  ])("refuse them where the module has %s", (_name, setup, values) => {
    const body = `${values}.at(-1)("vm")${RUN}`;
    expect(getVerdict(createLoad(body, `${HOST} ${setup}`))).toContain("can't prove");
  });

  it.each([
    ["an element of a list", "[1, 2][size % 2];"],
    ["a method that every object has", "size.toString();"],
    ["a plain member", "host.uptime();"],
    ["a member that process doesn't have", "host.other?.();"],
    ["a table of process", 'if (host.env.LEVEL === "debug") return 1;'],
    ["a method by one of two names", 'host[size > 0 ? "on" : "off"]("exit", () => {});'],
    [
      "an unknown element of a table of its own",
      "const names: any = { a: size }; if (names[String(size)] === 2) return 1;",
    ],
  ])("prove them where it takes %s", (_name, body) => {
    expect(getVerdict(createLoad(`host.on("exit", ${LOG}); ${body}`, HOST))).toBe("proved");
  });

  it("prove them where an imported process goes to a function", () => {
    const setup = `import host from "node:process"; const listen = (held: any) => { held.on("exit", ${LOG}); };`;
    expect(getVerdict(createLoad("listen(host);", setup))).toBe("proved");
  });

  it("prove them where it takes an unknown member of another object", () => {
    const setup = `
const host: any = process;
const sizes: Record<string, number> = { small: 1 };
const getSize = (name: string): number => sizes[name] + Object.values(sizes).length;`;
    const body = `host.on("exit", ${LOG}); getSize(String(size));`;
    expect(getVerdict(createLoad(body, setup))).toBe("proved");
  });
});

describe("a contract of a function that calls a method that process inherits", () => {
  const getClaim = (claim: string) =>
    getVerdict(`
export const load = (): number => { process.on("exit", ${LOG}); return 5; };
TLA.contract(load, ({ exit }) => ${claim});`);

  it("doesn't read a variable that the code loads into process.env", () => {
    const program = `
export const load = (): string => { process.loadEnvFile("a.env"); return process.env.MADE ?? ""; };
TLA.contract(load, ({ exit }) => !exit.ok || exit.value === "");`;
    expect(getVerdict(program)).toContain("can't prove");
  });

  it("doesn't take the method for a missing one", () => {
    expect(getClaim("!exit.ok")).toContain("can't prove a call of the host's on");
  });
});
