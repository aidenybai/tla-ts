import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { createJsTlaProgramOperators } from "../../src/js-tla-native";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import { createLibrary, readJsTlaFiles } from "../../src/typescript/spec/library";
import { prepareHostRuntime, prepareRuntime } from "../../src/typescript/spec/prepare";
import { getRealmQuery, recordHostRealm } from "../../src/typescript/spec/realm";

const getProgram = (
  date: string,
) => `const parts = new Intl.DateTimeFormat("en-US", { timeZone: "UTC" });
let threw = false;
try {
  parts.formatToParts.call(${date});
} catch {
  threw = true;
}
if (!threw) throw new Error("formatToParts read a Date");
`;

const runNode = (source: string) =>
  spawnSync(process.execPath, ["--input-type=commonjs", "-e", source], { encoding: "utf8" }).status;

const waitForClock = () => {
  const start = Date.now();
  while (Date.now() === start);
};

let runtime: ReturnType<typeof prepareRuntime>;
let recordedRuntime: ReturnType<typeof prepareRuntime>;

beforeAll(() => {
  const directory = join(import.meta.dirname, "../../ecmascript");
  runtime = prepareRuntime(directory);
  const files = readJsTlaFiles(directory);
  recordedRuntime = prepareHostRuntime(
    JSON.parse(
      JSON.stringify({ files, realm: recordHostRealm(getRealmQuery(createLibrary(files))) }),
    ),
  );
});

describe("compiles a Date of no arguments without reading the host's clock", () => {
  const compile = (source: string) =>
    compileToJsTla(source, "spec.ts", runtime).loadModule("ProgramCode") ?? "";

  it("gives the same spec each time it compiles a program that makes one", () => {
    const source = getProgram("new Date()");
    expect(runNode(source)).toBe(0);
    const first = compile(source);
    waitForClock();
    expect(compile(source)).toBe(first);
  });
});

describe("answers Intl from the host only for a spec that Node's realm compiles", () => {
  const source = 'new Intl.NumberFormat("de-DE").format(1234.5) + "a".localeCompare("b", "sv");\n';
  const getNames = (timeZone: string | undefined) =>
    createJsTlaProgramOperators((name) => name, timeZone).map((operator) => operator.name);

  it("registers the host's Intl for Node's realm and not for a recorded one, of the same code", () => {
    const live = compileToJsTla(source, "spec.ts", runtime);
    const recorded = compileToJsTla(source, "spec.ts", recordedRuntime);
    expect(live.loadModule("ProgramCode")).toBe(recorded.loadModule("ProgramCode"));
    expect(live.intlTimeZone).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(recorded.intlTimeZone).toBeUndefined();
    expect(getNames(live.intlTimeZone)).toEqual(
      expect.arrayContaining([
        "ProgramHostIntl",
        "ProgramHostLocale",
        "ProgramHostCanonicalLocale",
      ]),
    );
    expect(getNames(recorded.intlTimeZone)).not.toContain("ProgramHostIntl");
    expect(getNames(recorded.intlTimeZone)).not.toContain("ProgramHostLocale");
    expect(getNames(recorded.intlTimeZone)).not.toContain("ProgramHostCanonicalLocale");
  });
});
