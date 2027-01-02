import { describe, expect, it } from "vite-plus/test";
import { holdsInNode, isProved } from "./contract-harness";

const PLAIN = "class Box { a = 1; get(): number { return this.a; } }";
const ACCESSOR = "class Box { a = 1; get b(): number { return 1; } }";
const PRIVATE = "class Box { a = 1; #pin = 1; pin(): number { return this.#pin; } }";

const create = (setup: string, right: string, body: string, claim: string) =>
  `${setup}
export const run = (left: Box, right: ${right}): any => { ${body} };
TLA.contract(run, ({ exit }) => !exit.ok || ${claim});`;

const SAME =
  "(() => { const both = Object.assign(new Box(), { extra: 1 }); return [both, both]; })()";

const BREAKING = [
  ["a comparison", "return (left as any) === right;", "exit.value === false"],
  ["a write", "(right as any).a = 2; left.a = 1; return (right as any).a;", "exit.value === 2"],
  [
    "a defined key",
    'left.a = 1; Object.defineProperty(right, "a", { value: 7 }); return left.a;',
    "exit.value === 1",
  ],
  [
    "Object.assign",
    "left.a = 1; Object.assign(right, { a: 7 }); return left.a;",
    "exit.value === 1",
  ],
  [
    "a freeze",
    "Object.freeze(right); try { left.a = 5; } catch { return 1; } return 2;",
    "exit.value === 2",
  ],
  [
    "a test for a freeze",
    "Object.freeze(right); return Object.isFrozen(left);",
    "exit.value === false",
  ],
  ["a delete", 'delete (right as any).a; return "a" in left;', "exit.value === true"],
  [
    "a prototype",
    "Object.setPrototypeOf(right, null); return Object.getPrototypeOf(left) === null;",
    "exit.value === false",
  ],
  ["a set", "return new Set<any>([left, right]).size;", "exit.value === 2"],
  ["a list", "return ([left] as any[]).includes(right);", "exit.value === false"],
];

const MATCHING = ["{ extra: number }", "{ a: number; extra: number }"];

describe("contracts on a class instance and an object that may be the same", () => {
  for (const setup of [PLAIN, ACCESSOR, `export ${PRIVATE}`]) {
    for (const right of MATCHING) {
      it.each(BREAKING)(
        `doesn't prove a claim that %s breaks for ${setup} and ${right}`,
        (_title, body, claim) => {
          const program = create(setup, right, body, claim);
          expect(holdsInNode(program, SAME)).toBe(false);
          expect(isProved(program)).toBe(false);
        },
      );
    }
  }

  it.each(BREAKING.filter((row) => !/isFrozen|getPrototypeOf/.test(row[1])))(
    "keeps an instance that no caller can hold apart under %s",
    (_title, body, claim) => {
      expect(isProved(create(PRIVATE, "{ a: number; extra: number }", body, claim))).toBe(true);
    },
  );

  it.each([
    [
      "a write of another key",
      "const old = left.a; right.extra = 7; return left.a === old;",
      "exit.value === true",
    ],
    [
      "a delete of another key",
      "const old = left.a; delete (right as any).extra; return left.a === old;",
      "exit.value === true",
    ],
    [
      "a checked difference",
      "if ((left as any) === right) return 2; (right as any).a = 2; left.a = 1; return (right as any).a;",
      "exit.value === 2",
    ],
  ])("proves what %s keeps", (_title, body, claim) => {
    expect(isProved(create(PLAIN, "{ a: number; extra: number }", body, claim))).toBe(true);
  });
});

const PRIVATE_BOX = "class Box { id = 1; private pin = 1; get() { return this.pin; } }";
const PRIVATE_TWO = "class Two { id = 1; private pin = 1; get() { return this.pin; } }";
const PARENT = "class Base { private pin = 1; get() { return this.pin; } }";

const compareResult = (classes: string, picked: string) => `${classes}
const NONE: Two = new Two();
Object.freeze(NONE);
export const getNone = () => NONE;
export const pick = (): Box => ${picked};
TLA.contract(pick, ({ exit }) => exit.ok && exit.value.id === 1 && TLA.modifies(() => []));
export const run = () => ((pick() as object) === NONE ? 0 : 1);
TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);`;

describe("contracts on a result of a class and an object of another class", () => {
  it.each([
    ["private", `${PRIVATE_BOX}\n${PRIVATE_TWO}`],
    ["protected", `${PRIVATE_BOX}\n${PRIVATE_TWO}`.replaceAll("private", "protected")],
    [
      "#private",
      `${PRIVATE_BOX}\n${PRIVATE_TWO}`
        .replaceAll("private pin", "#pin")
        .replaceAll("this.pin", "this.#pin"),
    ],
    [
      "private next to those of a shared parent",
      `${PARENT}
class Box extends Base { id = 1; private own = 1; read() { return this.own; } }
class Two extends Base { id = 1; private own = 1; read() { return this.own; } }`,
    ],
  ])("knows that they differ where the classes have %s members", (_title, classes) => {
    expect(isProved(compareResult(classes, "new Box()"))).toBe(true);
  });

  it.each([
    ["have no private members", "class Box { id = 1; }\nclass Two { id = 1; }", "NONE"],
    ["extend each other", `${PRIVATE_BOX}\nclass Two extends Box {}`, "NONE"],
    [
      "share the parent that has the private member",
      `${PARENT}\nclass Box extends Base { id = 1; }\nclass Two extends Base { id = 1; }`,
      "NONE",
    ],
    [
      "come from one class expression",
      `const create = () => class { id = 1; private pin = 1; get() { return this.pin; } };
const Box = create();
const Two = create();
type Box = InstanceType<typeof Box>;
type Two = InstanceType<typeof Two>;`,
      "NONE",
    ],
    ["differ and a cast hides it", `${PRIVATE_BOX}\n${PRIVATE_TWO}`, "NONE as unknown as Box"],
    [
      "differ and a descriptor hides it",
      `${PRIVATE_BOX}\n${PRIVATE_TWO}`,
      'Object.getOwnPropertyDescriptor({ at: NONE }, "at")?.value',
    ],
    [
      "differ and a type guard hides it",
      `${PRIVATE_BOX}
${PRIVATE_TWO}
const isBox = (value: object): value is Box => value !== null;
const choose = (value: object) => (isBox(value) ? value : new Box());`,
      "choose(NONE)",
    ],
    [
      "differ and a comment hides it",
      `${PRIVATE_BOX}\n${PRIVATE_TWO}`,
      "{\n  // @ts-expect-error\n  return NONE;\n}",
    ],
  ])("asks whether they're the same where the classes %s", (_title, classes, picked) => {
    const program = compareResult(classes, picked);
    expect(holdsInNode(program, "[]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });
});

describe("contracts on an argument with an index signature", () => {
  const BOX = "class Box { a = 1; }";
  const ANY_KEYS = "{ [key: string]: any }";
  const WRITE = "right.a = 2; left.a = 1; return right.a;";
  const SAME_BOX = "(() => { const both = new Box(); return [both, both]; })()";

  it.each([
    [BOX, "Box", ANY_KEYS, WRITE, SAME_BOX],
    [BOX, ANY_KEYS, "Box", WRITE, SAME_BOX],
    [BOX, "Box", "{ [Key in string]: any }", WRITE, SAME_BOX],
    [
      BOX,
      "Box",
      ANY_KEYS,
      '(right as any)["a"] = 2; (left as any)["a"] = 1; return (right as any)["a"];',
      SAME_BOX,
    ],
    ["class Box { a = 1; #pin = 1; }", "Box", ANY_KEYS, WRITE, SAME_BOX],
    [
      "class Box { [key: string]: any; }",
      "Box",
      ANY_KEYS,
      "right.b = 2; left.b = 1; return right.b;",
      SAME_BOX,
    ],
    [
      "class Box { [key: string]: any; }",
      "Box",
      "{ a: number }",
      WRITE,
      "(() => { class Sub extends Box { a = 1; } const both = new Sub(); return [both, both]; })()",
    ],
    [
      BOX,
      "Box",
      ANY_KEYS,
      "const isSame = (left as any) === right; right.a = 2; left.a = 1; return isSame ? right.a : 2;",
      SAME_BOX,
    ],
    [
      "class Box { 0 = 1; }",
      "Box",
      "{ [key: number]: number }",
      "right[0] = 2; left[0] = 1; return right[0];",
      SAME_BOX,
    ],
    [
      "class Box { a1 = 1; }",
      "Box",
      "{ [key: `a${number}`]: number }",
      "right.a1 = 2; left.a1 = 1; return right.a1;",
      SAME_BOX,
    ],
    [
      "interface Run { (): void; a: number }",
      "Run",
      ANY_KEYS,
      WRITE,
      "(() => { const both = Object.assign(() => {}, { a: 1 }); return [both, both]; })()",
    ],
  ])("with %s know that %s may be a %s: %s", (setup, left, right, body, given) => {
    const write = (claim: string) => `export ${setup}
export const run = (left: ${left}, right: ${right}): any => { ${body} };
TLA.contract(run, ({ exit }) => !exit.ok || ${claim});`;
    expect(holdsInNode(write("exit.value === 2"), given)).toBe(false);
    expect(isProved(write("exit.value === 2"))).toBe(false);
    expect(isProved(write("exit.value === 2 || exit.value === 1"))).toBe(true);
  });
});
