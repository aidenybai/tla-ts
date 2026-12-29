import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createCliHarness } from "./cli-harness";

const COUNTER = `---- MODULE Counter ----
EXTENDS Naturals
VARIABLE count
Init == count = 0
Next == count < 3000 /\\ count' = count + 1
Spec == Init /\\ [][Next]_count
InRange == count \\in 0..3000
====
`;

const harness = createCliHarness();

const createProject = (name: string, bunVersion: string) => {
  const directory = join(harness.fixtures, name);
  mkdirSync(directory);
  writeFileSync(join(directory, "Counter.tla"), COUNTER);
  writeFileSync(join(directory, "Counter.cfg"), "SPECIFICATION Spec\nINVARIANT InRange\n");
  const bun = join(directory, "bun");
  writeFileSync(
    bun,
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo ${bunVersion}; exit; fi
cp compiled-units.ts "${directory}/units.ts"
cp -R contracts-language "${directory}/contracts-language"
printf '%s\\n' "$@" > "${directory}/arguments"
`,
    { mode: 0o755 },
  );
  return directory;
};

const compile = (directory: string, ...args: string[]) => {
  const result = harness.runCliWith(directory, ["compile", ...args], undefined, {
    TLA_TS_BUN: join(directory, "bun"),
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
};

describe.skipIf(process.platform === "win32")("tla compile", () => {
  it("checks the specification and builds an executable with its generated code", () => {
    const directory = createProject("compile", "1.5.0");
    const result = compile(directory, "-out", "./counter", "-deadlock", "Counter.tla");
    expect(result.output).toContain("3001 distinct states found");
    expect(result.output).toContain(
      "Wrote ./counter. Check with ./counter -deadlock Counter.tla\n",
    );
    expect(result.status).toBe(0);
    expect(readFileSync(join(directory, "units.ts"), "utf8")).toContain("=> {\n");
    const args = readFileSync(join(directory, "arguments"), "utf8").split("\n");
    expect(args).toContain("--aot");
    expect(args.find((argument) => argument.startsWith("--define="))).toMatch(
      /^--define=__TLA_TS_BUILD_ID__="[0-9a-f]{64}"$/,
    );
    expect(args.find((argument) => argument.startsWith("--outfile="))).toMatch(/\/counter$/);
  });

  it("puts the files that an import of tla names in the executable", () => {
    const directory = createProject("compile-language", "1.5.0");
    expect(compile(directory, "Counter.tla", "-deadlock").status).toBe(0);
    expect(readFileSync(join(directory, "arguments"), "utf8").split("\n")).toContain(
      "--asset=contracts-language",
    );
    for (const name of ["language.ts", "operators.ts"]) {
      expect(readFileSync(join(directory, "contracts-language", name), "utf8")).toBe(
        readFileSync(join(import.meta.dirname, "../../src/contracts", name), "utf8"),
      );
    }
  });

  it("leaves NODE_ENV for the executable to read when it runs", () => {
    const directory = createProject("compile-node-env", "1.5.0");
    expect(compile(directory, "Counter.tla", "-deadlock").status).toBe(0);
    expect(readFileSync(join(directory, "arguments"), "utf8").split("\n")).toContain(
      "--define=process.env.NODE_ENV=process.env.NODE_ENV",
    );
  });

  it("names the executable after the specification", () => {
    const directory = createProject("compile-name", "1.6.0");
    const result = compile(directory, "Counter.tla", "-deadlock", "-workers", "2");
    expect(result.output).toContain("Wrote ./tla-Counter.");
  });

  it("refuses a Bun without --aot before it checks the specification", () => {
    const directory = createProject("compile-old-bun", "1.4.5");
    const result = compile(directory, "Counter.tla");
    expect(result.output).toContain("The native build needs Bun 1.5.0 or later, not 1.4.5");
    expect(result.output).not.toContain("states found");
    expect(result.status).not.toBe(0);
  });

  it("prints its usage without a specification", () => {
    const directory = createProject("compile-usage", "1.5.1");
    expect(compile(directory).output).toContain("Usage: tla compile [-out <file>]");
  });
});
