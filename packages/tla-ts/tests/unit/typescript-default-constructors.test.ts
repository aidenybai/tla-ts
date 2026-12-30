import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const BOXES = `export interface Box { readonly kind: string; open(): string }
let opened = 0;
export const makeOpen = (): Box => ({ kind: "open", open: () => "" });
export const read = (box: Box): void => { opened = box.kind === "sealed" ? 2 : 1; };
export const isInRange = (): boolean => opened < 2;
`;

const SEALED = '({ kind: "sealed", open: () => "" })';

const runModel = (source: string, other = "") => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), source);
  writeFileSync(join(directory, "other.ts"), other);
  return runCli(directory, ["model.ts"]);
};

it.each([
  ["an arrow", `export default (): Box => ${SEALED};\n`],
  ["a function", `export default function (): Box { return ${SEALED}; }\n`],
])("builds an argument with %s without a name as the default export", (_kind, declaration) => {
  const result = runModel(`${BOXES}${declaration}`);
  expect(result.stdout).toContain("tla-ts calls read with Box := makeOpen(), default()\n");
  expect(result.stdout).toContain("Invariant isInRange is violated.");
  expect(result.status).toBe(12);
});

it("builds arguments with its own default export and with one from another file", () => {
  const result = runModel(
    `export interface Box { readonly kind: string; open(): string }
let last = "";
export default (): Box => ({ kind: "own", open: () => "" });
export { default as makeOther } from "./other.ts";
export const read = (box: Box): void => { last = box.kind; };
`,
    `import type { Box } from "./model.ts";
export default (): Box => ({ kind: "other", open: () => "" });
`,
  );
  expect(result.stdout).toContain(
    'tla-ts calls read with Box := default(), import("./other.ts").default()\n',
  );
  expect(result.stdout).toContain(" 3 distinct states found");
  expect(result.status).toBe(0);
});

it.each([
  [
    "its constructor",
    "kind: 0 | 1; constructor(kind: 0 | 1) { this.kind = kind; }",
    "new Sealed(kind)",
  ],
  [
    "its static method",
    "kind = 0; static make(): Sealed { const made = new Sealed(); made.kind = 1; return made; }",
    "new Sealed(), Sealed.make()",
  ],
])("builds an object of a class that is the default export with %s", (_way, members, calls) => {
  const result = runModel(`let opened = 0;
export default class Sealed { ${members} open(): number { return this.kind; } }
export const read = (box: Sealed): void => { opened = box.kind + 1; };
export const isInRange = (): boolean => opened < 2;
`);
  expect(result.stdout).toContain(`tla-ts calls read with Sealed := ${calls}\n`);
  expect(result.stdout).toContain("Invariant isInRange is violated.");
  expect(result.status).toBe(12);
});
