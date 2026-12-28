import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIRECTORY = join(import.meta.dirname, "npm-contracts");
const CLI = join(import.meta.dirname, "../../tla-ts/dist/cli.js");

const proveContract = async (name: string, from = "", to = "") => {
  const directory = mkdtempSync(join(DIRECTORY, "run-"));
  try {
    cpSync(join(DIRECTORY, `${name}.tla.ts`), join(directory, `${name}.tla.ts`));
    const source = readFileSync(join(DIRECTORY, `${name}.ts`), "utf8");
    expect(source).toContain(from);
    writeFileSync(join(directory, `${name}.ts`), source.replace(from, to));
    return await new Promise<string[]>((resolve) => {
      execFile(process.execPath, [CLI, `${name}.tla.ts`], { cwd: directory }, (_error, stdout) =>
        resolve(stdout.split("\n").filter((line) => /^(?:proved|failed|blocked) /.test(line))),
      );
    });
  } finally {
    rmSync(directory, { recursive: true });
  }
};

describe.concurrent("contracts over npm packages", () => {
  it.each([
    ["scores", ["init", "score", "swap", "getTotal", "readNested", "NonNegative"]],
    ["cart", ["init", "add", "NonNegative"]],
    ["account", ["init", "earn", "PaidPerVisit"]],
    ["hours", ["init", "work", "NonNegative"]],
  ])("proves %s for every input", async (name, proved) => {
    expect(await proveContract(name)).toEqual(proved.map((claim) => `proved ${claim}`));
  });

  it.each([
    ["scores", "held + points", "held + points + 1", "score"],
    ["scores", '"team.size");', '"team.size") % 1000;', "readNested"],
    ["cart", "max(1000)", "max(1001)", "add"],
    ["account", "visits += 1", "visits += size > 900 ? 2 : 1", "earn"],
    ["hours", "spent + minutes })", "spent + minutes, seconds: 60 })", "work"],
  ])("fails %s with %s changed to %s", async (name, from, to, broken) => {
    expect(await proveContract(name, from, to)).toContain(`failed ${broken}`);
  });

  it("rejects an exported schema whose code changes the state", async () => {
    const line = "export let total = 0;";
    expect(
      await proveContract(
        "cart",
        line,
        `${line}\nexport const Name = z.string().transform((text) => {\n  total = -1;\n  return text;\n});`,
      ),
    ).toEqual([]);
  });
});
