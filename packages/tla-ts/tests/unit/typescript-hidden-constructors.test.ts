import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const runModel = (source: string, room = "") => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), source);
  writeFileSync(join(directory, "room.ts"), room);
  return runCli(directory, ["model.ts"]);
};

const getRoom = (modifier: string, members: string) => `export class Room {
  readonly door: 0 | 1;
  ${modifier} constructor(door: 0 | 1) { this.door = door; }
  ${members}
  enter(): number { return this.door; }
}
`;

const MAKE = "static make(): Room { return new Room(0); }";

const GET_LENGTH = `const doors = ["open"];
export const getLength = (room: Room): number => doors[room.door].length;
`;

it.each([
  ["a private constructor", "private", MAKE],
  ["a protected constructor", "protected", MAKE],
  [
    "a private static method",
    "private",
    `private static build(door: 0 | 1): Room { return new Room(door); } ${MAKE}`,
  ],
  [
    "a protected static function",
    "private",
    `protected static readonly build = (door: 0 | 1): Room => new Room(door); ${MAKE}`,
  ],
])("builds an argument without %s", (_kind, modifier, members) => {
  const result = runModel(`${getRoom(modifier, members)}${GET_LENGTH}`);
  expect(result.stdout).toContain("tla-ts calls getLength with Room := Room.make()\n");
  expect(result.stdout).toContain("No error has been found.");
  expect(result.status).toBe(0);
});

it("builds an argument without the private constructor of a class from another file", () => {
  const result = runModel(
    `import { Room } from "./room.ts";\n${GET_LENGTH}`,
    getRoom("private", MAKE),
  );
  expect(result.stdout).toContain("tla-ts calls getLength with Room := Room.make()\n");
  expect(result.status).toBe(0);
});

it("builds an argument without a protected constructor that the class inherits", () => {
  const result = runModel(`class Base {
  readonly door: 0 | 1;
  protected constructor(door: 0 | 1) { this.door = door; }
  enter(): number { return this.door; }
}
export class Room extends Base { ${MAKE} }
${GET_LENGTH}`);
  expect(result.stdout).toContain("tla-ts calls getLength with Room := Room.make()\n");
  expect(result.status).toBe(0);
});

it("builds an argument with a public constructor over a protected one", () => {
  const result = runModel(`class Base {
  readonly door: 0 | 1;
  protected constructor(door: 0 | 1) { this.door = door; }
  enter(): number { return this.door; }
}
export class Room extends Base { constructor(door: 0 | 1) { super(door); } }
${GET_LENGTH}`);
  expect(result.stdout).toContain("tla-ts calls getLength with Room := new Room(door)\n");
  expect(result.stdout).toContain("getLength throws: TypeError");
  expect(result.status).toBe(10);
});

it.each(["private", "protected"])(
  "builds an argument with a %s constructor when nothing else does",
  (modifier) => {
    const result = runModel(
      `${getRoom(modifier, "")}export const getNext = (room: Room): number => room.door + 1;\n`,
    );
    expect(result.stdout).toContain("tla-ts calls getNext with Room := new Room(door)\n");
    expect(result.status).toBe(0);
  },
);

const ABSTRACT_ROOM =
  "export abstract class Room { readonly door = 1; abstract getName(): string }\n";

const HALL = 'class Hall extends Room { getName(): string { return "hall"; } }\n';

const READ = "export const read = (room: Room): number => room.door;\n";

const getLines = (source: string) =>
  frameModel(source, "/project/room.ts").notes?.filter((line) =>
    line.startsWith("tla-ts calls read "),
  );

it.each([
  [
    "a function returns the class",
    `${ABSTRACT_ROOM}${HALL}export const makeHall = (): Room => new Hall();\n`,
    "Room := makeHall()",
  ],
  ["a subclass is exported", `${ABSTRACT_ROOM}export ${HALL}`, "Room := new Hall()"],
  [
    "it has a static method that returns one",
    `${ABSTRACT_ROOM.replace("abstract getName", "static make(): Room { return new Hall(); } abstract getName")}${HALL}`,
    "Room := Room.make()",
  ],
])("calls no abstract constructor when %s", (_case, classes, called) => {
  expect(getLines(`${classes}${READ}`)).toEqual([`tla-ts calls read with ${called}`]);
});

it("calls an abstract constructor when nothing else makes the class", () => {
  expect(getLines(`${ABSTRACT_ROOM}${HALL}${READ}`)).toEqual([
    "tla-ts calls read with Room := new Room()",
  ]);
});

it("calls an abstract constructor when tla-ts can't list what the others take", () => {
  expect(
    getLines(
      `${ABSTRACT_ROOM}${HALL}export const makeHall = (owner: WeakRef<object>): Room => new Hall();\n${READ}`,
    ),
  ).toEqual(["tla-ts calls read with Room := new Room()"]);
});

it("calls no abstract constructor for the part of a type that the others leave out", () => {
  expect(
    getLines(`export abstract class Box<Kind extends "a" | "b"> {
  readonly kind: Kind;
  constructor(kind: Kind) { this.kind = kind; }
  abstract open(): string;
}
class Crate<Kind extends "a" | "b"> extends Box<Kind> { open(): string { return this.kind; } }
export const makeCrate = (): Box<"a"> => new Crate("a");
export const read = <Kind extends "a" | "b">(box: Box<Kind>): Kind => box.kind;
`),
  ).toEqual(["tla-ts calls read only with Box<Kind> := makeCrate()"]);
});

it("still lists plain records for the part of an interface that no constructor fills", () => {
  expect(
    getLines(`export interface Box<Kind extends "a" | "b"> { readonly kind: Kind; open(): string }
export const makeBox = (): Box<"a"> => ({ kind: "a", open: () => "a" });
export const read = <Kind extends "a" | "b">(box: Box<Kind>): Kind => box.kind;
`),
  ).toEqual([
    'tla-ts calls read with Box<Kind> := makeBox(); Kind := ({"a", "b"}); methods as tables of no argument',
  ]);
});
