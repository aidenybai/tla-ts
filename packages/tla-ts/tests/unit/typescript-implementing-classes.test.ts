import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";

const BOX = "interface Box { readonly size: number; open(): string }\n";

const SMALL = 'export const makeSmall = (): Box => ({ size: 1, open: () => "small" });\n';

const READ = "export const read = (box: Box): number => box.size;\n";

const BODY = '{ readonly size = 9; open(): string { return "large"; } }\n';

const CALLED = "tla-ts calls read with Box := makeSmall()";

const REASON = "as tla-ts skips a class that only implements the interface";

const getLines = (source: string, path = "/project/box.ts") =>
  frameModel(source, path).notes?.filter((line) => line.startsWith("tla-ts calls read "));

it.each([
  [
    "an exported class that implements the interface",
    `export class Large implements Box ${BODY}`,
    "new Large()",
  ],
  [
    "a function that returns such a class",
    `class Large implements Box ${BODY}export const makeLarge = (): Large => new Large();\n`,
    "makeLarge()",
  ],
  [
    "a class whose base class implements the interface",
    `class Base implements Box ${BODY}export class Large extends Base {}\n`,
    "new Large()",
  ],
  [
    "a class that implements an interface that extends it",
    `interface WideBox extends Box { open(): string }\nexport class Large implements WideBox ${BODY}`,
    "new Large()",
  ],
  [
    "the public static method of a class with a private constructor",
    `export class Large implements Box { readonly size = 9; private constructor() {} static make(): Large { return new Large(); } open(): string { return "large"; } }\n`,
    "Large.make()",
  ],
  [
    "the static method of an abstract class",
    `export abstract class Large implements Box { readonly size = 9; abstract open(): string; static make(): Large { return new Wide(); } }\nclass Wide extends Large { open(): string { return "wide"; } }\n`,
    "Large.make()",
  ],
  [
    "two classes in one line",
    `export class Large implements Box ${BODY}export class Huge implements Box ${BODY}`,
    "new Large(), new Huge()",
  ],
])("names %s", (_case, classes, skipped) => {
  expect(getLines(`${BOX}${classes}${SMALL}${READ}`)).toEqual([
    `${CALLED}, without ${skipped}, ${REASON}`,
  ]);
});

it("names a class with a type parameter", () => {
  expect(
    getLines(`interface Box<Value> { readonly value: Value; open(): string }
export class Large<Value> implements Box<Value> { readonly value: Value; constructor(value: Value) { this.value = value; } open(): string { return "large"; } }
export const makeSmall = (): Box<number> => ({ value: 1, open: () => "small" });
export const read = (box: Box<number>): number => box.value;
`),
  ).toEqual([
    `tla-ts calls read with Box<number> := makeSmall(), without new Large(value), ${REASON}`,
  ]);
});

it.each([
  ["a class of an imported module", 'import { Large } from "./large.ts";', "new Large().size"],
  [
    "a class once that two imports reach",
    'import { Large } from "./large.ts";\nimport * as large from "./large.ts";',
    "new Large().size + new large.Large().size",
  ],
])("names %s", (_case, imports, size) => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "tla-ts-implementing-classes-")));
  try {
    writeFileSync(join(directory, "box.ts"), `export ${BOX}${SMALL}`);
    writeFileSync(
      join(directory, "large.ts"),
      `import type { Box } from "./box.ts";\nexport class Large implements Box ${BODY}`,
    );
    const path = join(directory, "model.ts");
    const source = `${imports}
import { type Box, makeSmall } from "./box.ts";
export const getSize = (): number => ${size} + makeSmall().size;
${READ}`;
    writeFileSync(path, source);
    expect(getLines(source, path)).toEqual([`${CALLED}, without new Large(), ${REASON}`]);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

it.each([
  [
    "a class with a private constructor",
    `export class Large implements Box { readonly size = 9; private constructor() {} open(): string { return "large"; } }\n`,
    CALLED,
  ],
  [
    "an abstract class",
    "export abstract class Large implements Box { readonly size = 9; abstract open(): string }\n",
    CALLED,
  ],
  [
    "a class that implements another interface",
    `interface Lid { readonly size: number }\nexport class Large implements Lid ${BODY}`,
    CALLED,
  ],
])("doesn't name %s", (_case, classes, line) => {
  expect(getLines(`${BOX}${classes}${SMALL}${READ}`)).toEqual([line]);
});

it("doesn't name a class that implements the interface with another type argument", () => {
  expect(
    getLines(`interface Box<Value> { readonly value: Value; open(): string }
export class Large implements Box<string> { readonly value = "a"; open(): string { return "large"; } }
export const makeSmall = (): Box<number> => ({ value: 1, open: () => "small" });
export const read = (box: Box<number>): number => box.value;
`),
  ).toEqual(["tla-ts calls read with Box<number> := makeSmall()"]);
});

it("doesn't name a class that it calls because it also extends the type", () => {
  expect(
    getLines(`export class Box { size = 1; open(): string { return "box"; } }
export class Large extends Box implements Box {}
export const read = (box: Box): number => box.size;
`),
  ).toEqual(["tla-ts calls read with Box := new Box(), new Large()"]);
});
