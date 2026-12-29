import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const LINE = "only as the program starts: the file exports no function that tla-ts can call\n";

const MODEL = `export let count = 0;
export const use = (step: 0 | 1 | 2) => {
  count = step;
};
`;

const checkProgram = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "counter.ts"), MODEL);
  writeFileSync(join(directory, "model.ts"), `import { TLA } from "tla";\n${source}`);
  const result = runCli(directory, ["model.ts"]);
  return { status: result.status, output: result.stdout + result.stderr };
};

describe("a rule about the state of a file that exports nothing to call", () => {
  it.each([
    [
      "whose state another file changes",
      'import { count } from "./counter.ts";\nTLA.invariant(() => count < 2);\n',
      "invariantAt3",
    ],
    [
      "that doesn't export its function",
      "let count = 0;\nconst use = (step: 0 | 1 | 2) => {\n  count = step;\n};\nTLA.invariant(() => count < 2);\n",
      "invariantAt6",
    ],
    [
      "with a rule about a step",
      "let count = 0;\nTLA.always((before: { count: number }) => count >= before.count);\n",
      "alwaysAt3",
    ],
  ])("gets a line in a file %s", (_title, source, name) => {
    const result = checkProgram(source);
    expect(result.output).toContain(`tla-ts checks ${name} ${LINE}`);
    expect(result.status).toBe(0);
  });

  it("gets no line where the file exports the function of another file", () => {
    const result = checkProgram(
      'import { count } from "./counter.ts";\nexport { use } from "./counter.ts";\nTLA.invariant(() => count < 2);\n',
    );
    expect(result.output).not.toContain(LINE);
    expect(result.status).toBe(12);
  });

  it("gets no line for a law, which needs no step", () => {
    const result = checkProgram(
      "TLA.forall((left: 0 | 1, right: 0 | 1) => left + right === right + left);\n",
    );
    expect(result.output).not.toContain(LINE);
    expect(result.status).toBe(0);
  });
});
