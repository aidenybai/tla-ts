import { spawnSync } from "node:child_process";
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import ts from "@typescript/typescript6";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { type Checker, runCheck } from "../../../website/src/lib/run-check";
import { getJsTlaRuntime } from "../../src/compile";
import { compileJsTla } from "../../src/typescript/spec/api";
import { getExportLines } from "../../src/typescript/spec/frame";
import { DIST_CLI } from "./cli-harness";

const libraries = dirname(ts.getDefaultLibFilePath({}));
const checker: Checker = {
  compile: compileJsTla,
  getExportLines,
  runtime: await getJsTlaRuntime(),
  library: {
    files: new Map(),
    texts: new Map(
      globSync(join(libraries, "lib.*.d.ts")).map((path) => [
        basename(path),
        readFileSync(path, "utf8"),
      ]),
    ),
  },
  files: new Map(),
};

const IMPORT = `import { TLA } from "tla";
let total = 0;
`;
const ADD = `export const add = () => {
  total = (total + 1) % 3;
};
`;
const LAW = `export const law = TLA.forall((value: 0 | 1 | 2) => {
  TLA.assume(total + value > 1 && total + value < 1);
  return total === 99;
});
`;
const TOKEN = `export class Token {
  constructor() {
    throw new Error("no token");
  }
}
export const read = (token: Token) => token;
`;
const SYMBOL = `export const describeSymbol = (item: symbol) => item.description;
`;
const UNMET = "No call that tla-ts makes meets what law assumes, so a check of it says nothing";
const getUncalled = (file: string) =>
  `tla-ts can't check any export of ${file}: it calls no function that it exports, for the reasons above`;

describe("the playground and the command line agree on", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-website-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  const runBoth = async (fileName: string, source: string) => {
    writeFileSync(join(directory, fileName), source);
    const cli = spawnSync(process.execPath, [DIST_CLI, fileName, "-noGenerateSpecTE"], {
      cwd: directory,
      encoding: "utf8",
    });
    return { cli, shown: await runCheck({ typescript: { source, fileName } }, checker, () => {}) };
  };

  it.each([
    ["a parameter that no value fits", "symbol.ts", SYMBOL, getUncalled("symbol.ts")],
    ["a class whose constructor always throws", "token.ts", TOKEN, getUncalled("token.ts")],
  ])("%s, which leaves nothing to call", async (_title, fileName, source, detail) => {
    const both = await runBoth(fileName, source);
    expect(both.cli.status).toBe(75);
    expect(both.cli.stdout).toContain(detail);
    expect(both.shown).toMatchObject({
      status: "unchecked",
      title: "Nothing to check",
      detail,
      skippedLines: both.cli.stdout.match(/tla-ts calls no [^"\n]*/g),
    });
  });

  it.each([
    ["law", "law.ts", IMPORT + ADD + LAW, UNMET],
    ["law of a file whose class can't be built", "both.ts", IMPORT + TOKEN + LAW, UNMET],
    [
      "contract",
      "contract.ts",
      `import { TLA } from "tla";
export const half = (value: 2 | 4) => value / 2;
TLA.contract(half, ({ args, exit }) => {
  TLA.assume(args[0] > 4);
  return exit.ok;
});
`,
      UNMET.replace("law", "halfContract"),
    ],
  ])("a %s whose assumptions no call meets", async (_title, fileName, source, detail) => {
    const both = await runBoth(fileName, source);
    expect(both.cli.status).toBe(75);
    expect(both.cli.stdout).toContain(`Error: ${detail}`);
    expect(both.shown).toMatchObject({
      status: "unchecked",
      title: "Not everything was checked",
      detail,
    });
  });

  it("a violation beside a law whose assumptions no call meets", async () => {
    const both = await runBoth(
      "violated.ts",
      `${IMPORT}${ADD}${LAW}export const isSmall = () => total < 2;
`,
    );
    expect(both.cli.status).toBe(12);
    expect(both.shown).toMatchObject({
      status: "failed",
      title: "Invariant isSmall is violated",
    });
  });

  it.each([
    [
      "can't call",
      "symbol-and-add.ts",
      SYMBOL,
      [
        "tla-ts calls no describeSymbol: its parameter item takes values it can't list: symbol isn't finite: use a union of literals, or records, tuples, and sets of them",
      ],
    ],
    [
      "skips once their class throws",
      "token-and-add.ts",
      TOKEN,
      [
        "tla-ts calls no read: its parameter token takes no value, as every call of new Token throws: no token",
      ],
    ],
    [
      "finds in an exported object",
      "parts-and-add.ts",
      "export const parts = { read: () => total };\n",
      ["tla-ts calls no read of parts"],
    ],
    ["calls too", "add.ts", "export const isSmall = () => total < 3;\n", []],
  ])(
    "a function that it calls beside others that it %s",
    async (_title, fileName, others, skippedLines) => {
      const both = await runBoth(fileName, `let total = 0;\n${others}${ADD}`);
      expect(both.cli.status).toBe(0);
      expect(both.cli.stdout.match(/tla-ts calls no [^"\n]*/g) ?? []).toEqual(skippedLines);
      expect(both.shown).toMatchObject({
        status: "passed",
        title: "No error found",
        skippedLines,
      });
    },
  );
});
