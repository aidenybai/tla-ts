import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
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

it("names a function whose argument only a private constructor builds", () => {
  const result = runModel(`${getRoom("private", "")}${GET_LENGTH}`);
  expect(result.stdout).toContain(
    "tla-ts calls no getLength: its parameter room is an instance of a class, whose values tla-ts can't list\n",
  );
  expect(result.status).toBe(75);
});
