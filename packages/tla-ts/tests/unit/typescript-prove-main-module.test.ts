import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { getProgramProof } from "../../src/typescript/program-proof";
import { runTlapmIn } from "./cli-harness";

const DIRECTORY = mkdtempSync(join(tmpdir(), "tla-ts-main-module-"));
const LINK = `${DIRECTORY}-link`;
symlinkSync(DIRECTORY, LINK);

afterAll(() => {
  rmSync(LINK);
  rmSync(DIRECTORY, { recursive: true });
});

const PROGRAMS = {
  state: {
    main: "let size = 0;\nexport const bump = () => { size += 1; };\nexport const run = (step: number) => { size = 0; act(); return size; };",
    part: 'import { bump } from "./state.ts";\nexport const act = () => { bump(); };',
    value: 1,
    wrong: 0,
  },
  box: {
    main: "export const box = {};\nexport const run = (step: number) => act() === box;",
    part: 'import { box } from "./box.ts";\nexport const act = () => box;',
    value: true,
    wrong: false,
  },
  item: {
    main: "export class Item {}\nexport const run = (step: number) => act() instanceof Item;",
    part: 'import { Item } from "./item.ts";\nexport const act = () => new Item();',
    value: true,
    wrong: false,
  },
};

const getSource = (name: keyof typeof PROGRAMS, value: number | boolean) =>
  `import { TLA } from "tla";
import { act } from "./${name}-part.ts";
${PROGRAMS[name].main}
TLA.contract(run, ({ exit }) => exit.ok && exit.value === ${value});
`;

const NAMES = ["state", "box", "item"] as const;

for (const name of NAMES) {
  writeFileSync(join(DIRECTORY, `${name}.ts`), getSource(name, PROGRAMS[name].value));
  writeFileSync(join(DIRECTORY, `${name}-part.ts`), PROGRAMS[name].part);
}

const runClaim = (name: keyof typeof PROGRAMS, value: number | boolean) => {
  const directory = mkdtempSync(join(DIRECTORY, "claim-"));
  writeFileSync(join(directory, `${name}.ts`), getSource(name, value));
  writeFileSync(join(directory, `${name}-part.ts`), PROGRAMS[name].part);
  return runTlapmIn(directory, ["--threads", "1", `${name}.ts`]);
};

const SPELLINGS: [string, string][] = [
  ["a relative path", relative(process.cwd(), DIRECTORY)],
  ["a path with a dot", `./${relative(process.cwd(), DIRECTORY)}`],
  ["a path through its own folder", `${DIRECTORY}/../${basename(DIRECTORY)}`],
  ["a path through a link", LINK],
  ["a relative path through a link", relative(process.cwd(), LINK)],
];

describe("tla tlapm runs the main module once where another module imports it", () => {
  it.each(NAMES)("proves the right claim of %s by a relative path", (name) => {
    const result = runClaim(name, PROGRAMS[name].value);
    expect(result.stdout + result.stderr).toMatch(/All \d+ obligations? proved/);
  });

  it.each(NAMES)("doesn't prove the wrong claim of %s by a relative path", (name) => {
    const result = runClaim(name, PROGRAMS[name].wrong);
    expect(result.stdout + result.stderr).toMatch(/\d+\/\d+ obligations? failed/);
  });

  it.each(SPELLINGS)(
    "writes the same proof by %s as by an absolute path",
    async (_title, folder) => {
      for (const name of NAMES) {
        const source = getSource(name, PROGRAMS[name].value);
        const fileName = `${name}.ts`;
        const absolute = await getProgramProof({ source, fileName: join(DIRECTORY, fileName) });
        const given = await getProgramProof({ source, fileName: `${folder}/${fileName}` });
        expect(given.source).toBe(absolute.source);
      }
    },
  );

  it("names the file by the path that it was given", async () => {
    const source = getSource("state", 1).replace(
      "act(); return",
      "act(); eval(String(step)); return",
    );
    await expect(getProgramProof({ source, fileName: `${LINK}/state.ts` })).rejects.toThrow(
      `${LINK}/state.ts:5:`,
    );
  });
});
