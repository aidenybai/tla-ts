import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";

const SCRIPT = resolve(import.meta.dirname, "../../../../skills/tla/statechart.ts");

const root = mkdtempSync(join(tmpdir(), "tla-ts-statechart-skill-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
symlinkSync(DIST_CLI, join(root, "node_modules/.bin/tla"));

const drawChart = (name: string, files: Record<string, string>, args: string[] = []) => {
  const directory = join(root, name);
  mkdirSync(directory);
  for (const [path, content] of Object.entries(files))
    writeFileSync(join(directory, path), content);
  const run = spawnSync(
    process.execPath,
    [SCRIPT, Object.keys(files)[0], "--out", "out", ...args],
    { cwd: directory, encoding: "utf8" },
  );
  const read = (file: string) => {
    const path = join(directory, "out", file);
    return existsSync(path) ? readFileSync(path, "utf8") : undefined;
  };
  return {
    status: run.status,
    stderr: run.stderr,
    report: read("report.md"),
    page: read("chart.html"),
    mermaid: read("chart.mmd"),
    svg: read("chart.svg"),
  };
};

const getCounter = (definitions: string) => `---- MODULE Counter ----
EXTENDS Naturals
VARIABLE count
Init == count = 0
Next == count < 2 /\\ count' = count + 1
${definitions}
====
`;

const getWord = (first: string, second: string) => `---- MODULE Word ----
VARIABLE word
Init == word = "${first}"
Next == word = "${first}" /\\ word' = "${second}"
Same == word = "${first}"
====
`;

describe("statechart skill", () => {
  it("reports no broken rule for a check that passes", () => {
    const chart = drawChart("pass", {
      "Counter.tla": getCounter("Small == count < 3"),
      "Counter.cfg": "INIT Init\nNEXT Next\nINVARIANT Small\n",
    });
    expect(chart.status).toBe(0);
    expect(chart.report).toContain("No rule breaks.");
    expect(chart.page).toContain("✓ No error found");
  });

  it("reports an invariant that the initial state breaks", () => {
    const chart = drawChart("initial", {
      "Counter.tla": getCounter("Positive == count > 0\nSmall == count < 2"),
      "Counter.cfg": "INIT Init\nNEXT Next\nINVARIANTS Positive Small\n",
    });
    expect(chart.report).toContain("2 rules break: Positive, Small.");
    expect(chart.report).toContain("## Positive\n\n1. count = 0 (count = 0)\n\n## Small");
    expect(chart.page).toContain("✕ Positive breaks");
    expect(chart.page).not.toContain("No error found");
    expect(chart.mermaid).toContain("class s0 breaks");
  });

  it("reports a check that throws in a reachable state", () => {
    const chart = drawChart("throws", {
      "names.ts": `let level = 0;
const names = ["low", "high"];
export const rise = () => {
  if (level < 2) level++;
};
export const checkName = () => names[level].length > 0;
`,
    });
    expect(chart.report).not.toContain("No rule breaks");
    expect(chart.report).toContain("Evaluating invariant checkName failed.");
    expect(chart.report).toContain("Cannot read properties of undefined (reading 'length')");
    expect(chart.report).toContain("3. level = 2 (level = 2)");
    expect(chart.page).toContain("✕ Evaluating invariant checkName failed.");
    expect(chart.page).not.toContain("No error found");
  });

  it("reports a temporal property that is violated", () => {
    const chart = drawChart("temporal", {
      "Counter.tla": getCounter("Spec == Init /\\ [][Next]_count\nDone == <>(count = 2)"),
      "Counter.cfg": "SPECIFICATION Spec\nPROPERTY Done\n",
    });
    expect(chart.report).toContain("Temporal property Done was violated.");
    expect(chart.page).not.toContain("No error found");
  });

  it("fails with the error of tla and writes no chart when tla rejects the file", () => {
    const chart = drawChart("rejected", {
      "count.ts": `let count = 0;
/** @faair */
export const add = () => {
  if (count < 3) count++;
};
`,
    });
    expect(chart.status).not.toBe(0);
    expect(chart.stderr).toContain("Unknown tag: @faair");
    expect(chart.page).toBeUndefined();
    expect(chart.report).toBeUndefined();
  });

  it("fails when an assumption is false, because no state is checked", () => {
    const chart = drawChart("assumption", {
      "Counter.tla": getCounter("ASSUME 1 = 2"),
      "Counter.cfg": "INIT Init\nNEXT Next\n",
    });
    expect(chart.status).not.toBe(0);
    expect(chart.stderr).toContain("Error: Assumption line 6, col 8");
    expect(chart.page).toBeUndefined();
  });

  it("keeps the spaces and backslashes of a string value", () => {
    const view = 'export const state = (variables) => variables.word.replaceAll("\\\\", "/");\n';
    const spaces = drawChart("spaces", {
      "Word.tla": getWord("p q", "p    q"),
      "Word.cfg": "INIT Init\nNEXT Next\nINVARIANT Same\n",
    });
    expect(spaces.report).toContain("2 model states, drawn as 2 chart states and 1 arrows.");
    expect(spaces.report).toContain('2. word = "p    q" (word = "p    q")');
    const backslash = drawChart(
      "backslash",
      {
        "Word.tla": getWord("C:\\\\new", "a\\\\b"),
        "Word.cfg": "INIT Init\nNEXT Next\nINVARIANT Same\n",
        "view.ts": view,
      },
      ["--view", "view.ts"],
    );
    expect(backslash.mermaid).toContain('state "C:/new" as s0');
    expect(backslash.report).toContain('1. C:/new (word = "C:\\\\new")');
  });

  it("escapes the names that a view gives", () => {
    const chart = drawChart(
      "names",
      {
        "Counter.tla": getCounter(""),
        "Counter.cfg": "INIT Init\nNEXT Next\n",
        "view.ts": `export const title = "Lamp: day mode";
export const group = () => 'the "busy" phase';
export const colors = { 'the "busy" phase': "blue" };
`,
      },
      ["--view", "view.ts"],
    );
    expect(chart.mermaid).toContain('title: "Lamp: day mode"\n');
    expect(chart.svg).toContain('data-group="the &quot;busy&quot; phase"');
    expect(chart.svg).toContain('data-frame="the &quot;busy&quot; phase"');
  });
});
