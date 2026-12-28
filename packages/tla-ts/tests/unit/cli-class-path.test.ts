import { realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createCliHarness, JAR_174 } from "./cli-harness";

const cli = createCliHarness();

const checkMain = (classPath: string) => {
  const lines = cli
    .runCliWith("class-path", ["-cp", classPath, "tlc2.TLC", "Main.tla"])
    .stdout.split("\n");
  return {
    printed: lines.find((line) => line.startsWith("<<")),
    parsed: lines.find((line) => /^Parsing file .*Shared\.tla/.test(line)),
  };
};

describe("the CLI finds modules at the root of a class path entry, as SANY's SimpleFilenameToStream does", () => {
  it("reads a module from a jar, after the standard modules", () => {
    const run = checkMain("Modules.jar");
    const jar = realpathSync(join(cli.fixtures, "class-path/Modules.jar"));
    expect(run.printed).toBe('<<"jar", 2>>');
    expect(run.parsed).toMatch(/tlc-\d+\/Shared\.tla \(jar:file:/);
    expect(run.parsed?.endsWith(`(jar:file:${jar}!/Shared.tla)`)).toBe(true);
  });

  it("reads a module from the first entry that has it, and names the file a link leads to", () => {
    const folder = join(cli.fixtures, "class-path/modules");
    symlinkSync(folder, join(cli.fixtures, "class-path/linked"));
    const run = checkMain("missing.jar:linked:Modules.jar");
    expect(run.printed).toBe('<<"folder", 2>>');
    expect(run.parsed).toBe(`Parsing file ${realpathSync(folder)}/Shared.tla`);
  });

  it("names the temporary copy of a module TLC 1.7.4 finds on the class path", () => {
    const run = checkMain(`${JAR_174}:modules`);
    expect(run.printed).toBe('<<"folder", 2>>');
    expect(run.parsed).not.toContain("class-path/modules");
  });
});
