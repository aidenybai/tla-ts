import { describe, expect, it } from "vite-plus/test";
import { holdsInNode, isProved } from "./contract-harness";

const BOX = `class Box {
  count = 0;
  #own = 1;
  #hit() { return 7; }
  static is(value: object) { return #own in value; }
  static get(value: { count: number }) { return (value as Box).#own; }
  static set(value: { count: number }) { (value as Box).#own = 2; }
  static call(value: { count: number }) { return (value as Box).#hit(); }
}
`;

const create = (setup: string, body: string, claim: string, type = "{ count: number }") =>
  `${setup}
export const run = (held: ${type}): any => { ${body} };
TLA.contract(run, ({ exit }) => ${claim});`;

const IS_APART = "return !Box.is(held);";
const IS_TRUE = "exit.ok && exit.value === true";

describe("contracts on a private member of a class", () => {
  it.each([
    ["is exported", `export ${BOX}`],
    ["is exported under another name", `${BOX} export { Box as Other };`],
    ["is the default export", `${BOX} export default Box;`],
    ["has an exported subclass", `${BOX} export class Sub extends Box { extra = 1; }`],
    ["has an exported instance", `${BOX} export const made = new Box();`],
    ["has an instance in an exported list", `${BOX} export const all: unknown[] = [new Box()];`],
    ["is in a field of an exported class", `${BOX} export class Two { box = new Box(); }`],
    [
      "is what an exported function gives",
      `${BOX} export const make = (): { count: number } => new Box();`,
    ],
    [
      "has a static method that makes one",
      `${BOX.replace("#hit", "static make(): { count: number } { return new this(); } #hit")} export const make = (): { count: number } => Box.make();`,
    ],
    [
      "is made under another name",
      `${BOX} const Held = Box; export const make = (): { count: number } => new Held();`,
    ],
    ["is made behind a cast", `${BOX} export const make = (): any => new Box() as unknown;`],
    [
      "has a name of its own",
      `const Box = class Inner ${BOX.slice("class Box ".length)}; export const make = (): object => new Box();`,
    ],
    [
      "is what an export passes on",
      `${BOX} export const make = (give: (value: { count: number }) => void) => give(new Box());`,
    ],
  ])("takes an argument for an instance of a class that %s", (_title, setup) => {
    const program = create(setup, IS_APART, IS_TRUE);
    expect(holdsInNode(program, "[new Box()]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it.each([
    ["no export gives", BOX, "{ count: number }"],
    [
      "only a number of leaves the module",
      `${BOX} const mine = new Box(); export const give = (): number => mine.count;`,
      "{ count: number }",
    ],
    ["declares another type of field", `export ${BOX}`, "{ count: string }"],
    [
      "nothing makes",
      `${BOX} export const isBox = (value: object) => Box.is(value); export const make = (): object => ({ count: 1 });`,
      "{ count: number }",
    ],
    [
      "has the fields of an exported class",
      `${BOX} const mine = new Box(); export const give = (): number => mine.count; export class Other { count = 0; }`,
      "{ count: number }",
    ],
  ])("takes no argument for an instance of a class that %s", (_title, setup, type) => {
    expect(isProved(create(setup, IS_APART, IS_TRUE, type))).toBe(true);
  });

  it.each(["get", "set", "call"])("doesn't prove that %s always throws", (name) => {
    const program = create(`export ${BOX}`, `Box.${name}(held);`, "!exit.ok");
    expect(holdsInNode(program, "[new Box()]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it.each(["get", "set", "call"])("doesn't prove that %s never throws", (name) => {
    const program = create(`export ${BOX}`, `Box.${name}(held);`, "exit.ok");
    expect(holdsInNode(program, "[{ count: 1 }]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it.each([
    ["a guarded read", "if (Box.is(held)) Box.get(held); return true;", IS_TRUE],
    ["a caught read", "try { Box.get(held); } catch {} return true;", IS_TRUE],
    ["a method's result", "return Box.call(held);", "!exit.ok || exit.value === 7"],
    ["two equal tests", "return Box.is(held) === Box.is(held);", IS_TRUE],
    ["an object that the call makes", "return !Box.is({ count: 1 });", IS_TRUE],
    ["an instance that the call makes", "return Box.is(new Box());", IS_TRUE],
  ])("proves a claim on %s", (_title, body, claim) => {
    expect(isProved(create(`export ${BOX}`, body, claim))).toBe(true);
  });
});
