import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { createStepEngineHarness } from "./step-engine-harness";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const CAST = "const as = <Type>(value: unknown): Type => value as Type;\n";

const check = (source: string, args: string[] = []) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), CAST + source);
  return runCli(directory, [...args, "model.ts"]);
};

const getReturned = (prints: string[]) =>
  prints.flatMap((line) => {
    const match = /^"(\w+) returns (.*), outside its declared return type .*"$/.exec(line);
    return match === null ? [] : [`${match[1]}: ${match[2].replaceAll('\\"', '"')}`];
  });

const harness = createStepEngineHarness();

const getComparedReturned = async (source: string) => {
  const result = await harness.checkModel(CAST + source, "differential");
  expect([result.message, result.status]).toEqual([undefined, "success"]);
  return getReturned(result.prints);
};

const LIST = "export interface List { value: number; next: List | null }\n";

const CASES = [
  {
    name: "a linked list",
    source: `${LIST}export const good = (): List =>
  ({ value: 1, next: { value: 2, next: { value: 3, next: { value: 4, next: null } } } });
export const level1 = (): List => as({ value: "1", next: null });
export const level2 = (): List => as({ value: 1, next: { value: "2", next: null } });
export const level3 = (): List => as({ value: 1, next: { value: 2, next: { value: "3", next: null } } });
export const level4 = (): List =>
  as({ value: 1, next: { value: 2, next: { value: 3, next: { value: "4", next: null } } } });
export const cut = (): List => as({ value: 1, next: { value: 2, next: {} } });
export const notObject = (): List => as({ value: 1, next: 5 });
`,
    returned: [
      'level1: an object whose value is "1"',
      'level2: an object whose next.value is "2"',
      'level3: an object whose next.next.value is "3"',
      'level4: an object whose next.next.next.value is "4"',
      "cut: an object whose next.next.value is undefined",
      "notObject: an object whose next is 5",
    ],
  },
  {
    name: "a value that holds itself",
    source: `${LIST}const getRing = (values: unknown[]): List => {
  const items = values.map((value) => ({ value, next: null as unknown }));
  items.forEach((item, index) => { item.next = items[(index + 1) % items.length]; });
  return as(items[0]);
};
export const ring = (): List => getRing([1]);
export const pairRing = (): List => getRing([1, 2]);
export const wrongRing = (): List => getRing(["1"]);
export const wrongPairRing = (): List => getRing([1, "2"]);
`,
    returned: [
      'wrongRing: an object whose value is "1"',
      'wrongPairRing: an object whose next.value is "2"',
    ],
  },
  {
    name: "two types that refer to each other",
    source: `export interface Folder { name: string; files: File[] }
export interface File { size: number; parent: Folder | null }
export const good = (): Folder =>
  ({ name: "a", files: [{ size: 1, parent: { name: "b", files: [{ size: 2, parent: null }] } }] });
export const looped = (): Folder => {
  const folder: Folder = { name: "a", files: [] };
  folder.files.push({ size: 1, parent: folder });
  return folder;
};
export const wrongFile = (): Folder => as({ name: "a", files: [{ size: "1", parent: null }] });
export const wrongParent = (): Folder =>
  as({ name: "a", files: [{ size: 1, parent: { name: 2, files: [] } }] });
export const wrongInnerFile = (): Folder =>
  as({ name: "a", files: [{ size: 1, parent: { name: "b", files: [{ size: "2", parent: null }] } }] });
export const fromFile = (): File =>
  as({ size: 1, parent: { name: "a", files: [{ size: "2", parent: null }] } });
`,
    returned: [
      'wrongFile: an object whose files[0].size is "1"',
      "wrongParent: an object whose files[0].parent.name is 2",
      'wrongInnerFile: an object whose files[0].parent.files[0].size is "2"',
      'fromFile: an object whose parent.files[0].size is "2"',
    ],
  },
  {
    name: "a type that refers to itself before its other field",
    source: `export interface Link { next: Link | null; value: number }
export const wrongRing = (): Link => {
  const first: { next: unknown; value: unknown } = { next: null, value: "1" };
  first.next = first;
  return as(first);
};
export const wrongPairRing = (): Link => {
  const first: { next: unknown; value: unknown } = { next: null, value: 1 };
  first.next = { next: first, value: "2" };
  return as(first);
};
export const besideGood = (): Link => ({ next: { next: null, value: 1 }, value: 2 });
export const besideWrong = (): Link => as({ next: { next: null, value: 1 }, value: "2" });
`,
    returned: [
      'wrongRing: an object whose value is "1"',
      'wrongPairRing: an object whose next.value is "2"',
      'besideWrong: an object whose value is "2"',
    ],
  },
  {
    name: "one object that is reached as two types",
    source: `${LIST}export interface Tree { name: string; left: Tree | null }
export interface Both { list: List; tree: Tree }
export interface Swapped { tree: Tree; list: List }
const getRing = (value: unknown, name: unknown) => {
  const shared = { value, name, next: null as unknown, left: null as unknown };
  shared.next = shared;
  shared.left = shared;
  return shared;
};
const getHeldRing = (value: unknown, name: unknown) => {
  const inner = getRing(value, name);
  return { value: 1, name: "a", next: inner, left: inner };
};
export const good = (): Both => { const shared = getRing(1, "a"); return as({ list: shared, tree: shared }); };
export const wrongTree = (): Both => { const shared = getRing(1, 5); return as({ list: shared, tree: shared }); };
export const wrongLaterTree = (): Both => { const shared = getRing(1, 5); return as({ list: shared, tree: { name: "a", left: shared } }); };
export const wrongInnerTree =(): Both => { const shared = getHeldRing(1, 5); return as({ list: shared, tree: shared }); };
export const wrongInnerList = (): Swapped => { const shared = getHeldRing("1", "a"); return as({ tree: shared, list: shared }); };
`,
    returned: [
      "wrongTree: an object whose tree.name is 5",
      "wrongLaterTree: an object whose tree.left.name is 5",
      "wrongInnerTree: an object whose tree.left.name is 5",
      'wrongInnerList: an object whose list.next.value is "1"',
    ],
  },
  {
    name: "a union that holds itself through an array and a tuple",
    source: `export type Json = string | number | Json[] | { nested: Json };
export type Chain = [number, Chain | null];
export const good = (): Json => ["a", [1, { nested: [] }]];
export const wrong = (): Json => as(["a", [1, [true]]]);
export const chain = (): Chain => [1, [2, null]];
export const wrongChain = (): Chain => as([1, [2, ["3", null]]]);
export const shortChain = (): Chain => as([1, [2]]);
`,
    returned: [
      "wrong: an array",
      'wrongChain: an array whose [1][1][0] is "3"',
      "shortChain: an array whose [1] is an array",
    ],
  },
  {
    name: "a generic type inside itself whose arguments get no larger",
    source: `export type Option<Item> = { tag: "None" } | { tag: "Some"; value: Item };
export interface Pair<First, Second> { first: First; second: Second; swapped: Pair<Second, First> | null }
export const good = (): Option<Option<number>> => ({ tag: "Some", value: { tag: "Some", value: 1 } });
export const wrong = (): Option<Option<number>> => as({ tag: "Some", value: { tag: "Some", value: "1" } });
export const swapped = (): Pair<number, string> => ({ first: 1, second: "a", swapped: { first: "b", second: 2, swapped: null } });
export const wrongSwapped = (): Pair<number, string> => as({ first: 1, second: "a", swapped: { first: 2, second: "b", swapped: null } });
`,
    returned: [
      'wrong: an object whose value.value is "1"',
      "wrongSwapped: an object whose swapped.first is 2",
    ],
  },
  {
    name: "a generic type inside itself whose arguments grow",
    source: `export interface Nest<Item> { value: Item; next: Nest<Item[]> | null }
export interface Boxed<Item> { value: Item; next: Boxed<{ inner: Item }> | null }
export const good = (): Nest<number> => ({ value: 1, next: { value: [2], next: { value: [[3]], next: null } } });
export const level1 = (): Nest<number> => as({ value: "1", next: null });
export const level2 = (): Nest<number> => as({ value: 1, next: { value: 2, next: null } });
export const boxed = (): Boxed<number> => as({ value: "1", next: null });
`,
    returned: [
      'level1: an object whose value is "1"',
      "level2: an object whose next.value is 2",
      'boxed: an object whose value is "1"',
    ],
  },
  {
    name: "a type of its own that another type stops at",
    source: `export interface Nest<Item> { value: Item; next: Nest<Item[]> | null }
export interface Outer<Item> { other: Other<Item> | null }
export interface Other<Item> { value: Item; back: Outer<Item[]> | null }
export const nest = (): Nest<number> => ({ value: 1, next: null });
export const innerNest = (): Nest<number[]> => as({ value: 2, next: null });
export const outer = (): Outer<number> => as({ other: { value: "1", back: null } });
export const other = (): Other<number> => as({ value: 1, back: 5 });
`,
    returned: [
      "innerNest: an object whose value is 2",
      'outer: an object whose other.value is "1"',
      "other: an object whose back is 5",
    ],
  },
];

describe("checks a declared return type past where it refers to itself", () => {
  it.each(CASES)("in $name", async (entry) => {
    expect(await getComparedReturned(entry.source)).toEqual(entry.returned);
  });

  const MEMBERS = [
    '{ kind: "a"; value: number; next: Item | null }',
    '{ kind: "b"; value: string; next: Item | null }',
    "{ size: number; next: Item | null }",
    "{ name: string; next: Item | null }",
  ];
  const ORDERS = [0, 1, 2, 3].map((start) => MEMBERS.map((_member, index) => (start + index) % 4));

  it.each([...ORDERS, ...ORDERS.map((order) => order.toReversed())])(
    "with the same text for a union's members in the order %i, %i, %i, %i",
    async (...order) => {
      const source = `export type Item = ${order.map((index) => MEMBERS[index]).join(" | ")};
export const good = (): Item => ({ kind: "a", value: 1, next: { size: 2, next: { name: "c", next: { kind: "b", value: "d", next: null } } } });
export const wrong = (): Item => as({ kind: "a", value: 1, next: { size: 2, next: { kind: "b", value: 3, next: null } } });
export const wrongRing = (): Item => {
  const first: { kind: string; value: number; next: unknown } = { kind: "a", value: 1, next: null };
  first.next = { size: "2", next: first };
  return as(first);
};
`;
      expect(await getComparedReturned(source)).toEqual([
        "wrong: an object",
        "wrongRing: an object",
      ]);
    },
  );

  it("in a tree whose nodes differ only in a tag", async () => {
    const source = `declare enum Size { Small, Large }
interface Tagged<Tag> { tag: Tag; value: number; inner: (Tagged<"leaf"> | Tagged<"branch"> | Tagged<Size.Small>)[] }
const leaf = { tag: "leaf", value: 1, inner: [] };
export const wrong = (): Tagged<"branch"> => as({ tag: "branch", value: 1, inner: [leaf, { tag: "leaf", value: "2", inner: [] }] });
export const wrongSmall = (): Tagged<"leaf"> => as({ tag: "leaf", value: 1, inner: [{ tag: 0, value: 1, inner: [{ tag: "branch", value: "2", inner: [] }] }] });
export const correct = (): Tagged<"branch"> => as({ tag: "branch", value: 1, inner: [leaf, { tag: 0, value: 2, inner: [leaf] }] });
`;
    expect(await getComparedReturned(source)).toEqual([
      "wrong: an object whose inner[1] is an object",
      "wrongSmall: an object whose inner[0].inner[0] is an object",
    ]);
  });

  it.each([
    [[], 0],
    [["-checkTypes"], 10],
  ])("in a tree of lists with the options %j", (args, status) => {
    const result = check(
      `interface Tree { readonly value: number; readonly children: readonly Tree[] }
export const make = (): Tree => as({ value: 1, children: [{ value: "a", children: [] }] });
`,
      args,
    );
    expect(result.status).toBe(status);
    expect(result.stdout).toContain('children[0].value is \\"a\\"');
  });

  it("in a type that a callback's type predicate names", () => {
    const source = `interface Link { next: Link | null; pair: { left: Link | null } | null }
type Linked = "a" & { link?: Link };
export const read = (isLinked: (value: "a" | "b") => value is Linked): number => {
  if (!isLinked("a") || isLinked("b")) throw new Error("the predicate differs from its type");
  return 1;
};
`;
    expect(check(source).status).toBe(0);
  });

  it("in a type that 40 levels each hold twice", () => {
    const levels = Array.from(
      { length: 40 },
      (_value, index) =>
        `interface Level${index + 1} { left: Level${index}; right: Level${index} }\n`,
    );
    const source = `interface Level0 { value: number }\n${levels.join("")}export const good = (): Level40 | null => null;
export const wrong = (): Level2 => as({ left: { left: { value: 1 }, right: { value: "1" } }, right: { left: { value: 1 }, right: { value: 1 } } });
`;
    const result = check(source);
    expect(result.status).toBe(0);
    expect(getReturned(result.stdout.split("\n"))).toEqual([
      'wrong: an object whose left.right.value is "1"',
    ]);
  });

  it("in a type 16,000 levels deep, in a union that accepts any value", () => {
    const tags = Array.from(
      { length: 400 },
      (_value, index) => `t${index}: "t${(index + 1) % 400}"`,
    );
    const source = `interface Step { ${tags.join("; ")} }
interface State<Tag extends keyof Step> { next: State<Step[Tag]>${"[]".repeat(40)} }
export const read = <Item extends { x: number }>(item: Item): Item["x"] | State<"t0"> => item.x;
`;
    expect(check(source).status).toBe(0);
  });

  const getListReturned = (length: number, last: string) => {
    const result = check(`${LIST}export const read = (): List => {
  let list = as<List>({ value: ${last}, next: null });
  for (let count = 1; count < ${length}; count++) list = { value: count, next: list };
  return list;
};
`);
    expect(result.status).toBe(0);
    return getReturned(result.stdout.split("\n"));
  };

  it("in a list of 20,000 items", () => {
    expect(getListReturned(20_000, "0")).toEqual([]);
  });

  it("in a list of 2,000 items whose last is wrong", () => {
    expect(getListReturned(2000, '"0"')).toEqual([
      `read: an object whose ${"next.".repeat(1999)}value is "0"`,
    ]);
  });
});

describe("-checkTypes", () => {
  const getParsedSource = (value: string) =>
    `${LIST}const parse = (text: string): List => JSON.parse(text);\nexport const read = () => parse('{"value":1,"next":{"value":${value},"next":null}}').value;\n`;

  it("passes where each value inside another of the same type is right", () => {
    expect(check(getParsedSource("2"), ["-checkTypes"]).status).toBe(0);
  });

  it("fails where a value inside another of the same type is wrong", () => {
    const result = check(getParsedSource('"2"'), ["-checkTypes"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain('whose next.value is \\"2\\", outside its return type List');
  });

  it("passes a list of 20,000 items", () => {
    const source = `${LIST}export const read = () => {
  let list: unknown = null;
  for (let count = 0; count < 20000; count++) list = { value: count, next: list };
  return (list as List).value;
};
`;
    expect(check(source, ["-checkTypes"]).status).toBe(0);
  });

  it("names the wrong last item of a list of 30,000 items", () => {
    const result = check(`interface Item { value: number; "next-item": Item | null }
export const wrong = (): Item => {
  let item: unknown = { value: "last", "next-item": null };
  for (let count = 1; count < 30000; count++) item = { value: count, "next-item": item };
  return as(item);
};
`);
    expect(getReturned(result.stdout.split("\n"))).toEqual([
      `wrong: an object whose ${'["next-item"]'.repeat(29_999)}.value is "last"`,
    ]);
  });

  const PARSED = `${LIST}const getText = (last: string) => \`{"value":1,"next":{"value":\${last},"next":null}}\`;
let text = getText("2");
const parse = (): List => JSON.parse(text);
export const change = () => { text = getText('"2"'); };
export const read = () => parse().value;
`;

  it("reports a wrong value with the call stack that the TLA+ definitions give", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "model.ts"), PARSED);
    const [native, tla] = ["on", "off"].map((mode) =>
      spawnSync(
        process.execPath,
        [DIST_CLI, "-checkTypes", "-workers", "1", "-noGenerateSpecTE", "model.ts"],
        {
          cwd: directory,
          encoding: "utf8",
          env: { ...process.env, TLA_TS_STEP_ENGINE: mode },
        },
      )
        .stdout.split("\n")
        .filter((line) => !/^(Running|Starting|Finished)/.test(line)),
    );
    expect(tla.join("\n")).toContain('whose next.value is \\"2\\"');
    expect(tla.filter((line) => /^\d+\. Line \d+/.test(line)).length).toBeGreaterThan(1);
    expect(native).toEqual(tla);
  });

  it("finds the wrong value in native code", async () => {
    const result = await harness.checkModel(PARSED, "differential", "model.ts", undefined, {
      isTypeChecked: true,
    });
    expect(result.message).toContain('whose next.value is \\"2\\"');
    expect(result.entries).toContainEqual(["StrayText", expect.any(Number)]);
  });
});

describe("a type that can grow at each level", () => {
  const getNote = (name: string, levels = 8) =>
    `tla-ts checks values of the type ${name} only ${levels} levels deep: it accepts any value nested deeper\n`;
  const getNested = (depth: number, last: string) =>
    `${"{ value: 1, next: ".repeat(depth - 1)}{ value: ${last}, next: null }${" }".repeat(depth - 1)}`;

  it("is named in the line where another type holds it", () => {
    const result = check(`type Some<T> = T extends unknown ? readonly Some<T[]>[] : never;
interface Holder { some: Some<number> }
export const wrong = (): Holder => as({ some: [1] });
`);
    expect(getReturned(result.stdout.split("\n"))).toEqual(["wrong: an object whose some[0] is 1"]);
    expect(result.stdout.split(getNote("Some"))).toHaveLength(2);
    expect(result.stdout.split("levels deep")).toHaveLength(2);
  });

  const NEST = "interface Nest<Item> { value: number; next: Nest<Item[]> | null }\n";

  it.each([[[]], [["-checkTypes"]]])("is checked for 8 levels with the options %j", (args) => {
    const result = check(
      `${NEST}export const wrong = (): Nest<number> => as(${getNested(8, '"8"')});
export const deeper = (): Nest<number> => as(${getNested(9, '"9"')});
`,
      args,
    );
    expect(result.stdout.split(getNote("Nest"))).toHaveLength(2);
    expect(result.stdout).toContain(`${"next.".repeat(7)}value is \\"8\\"`);
    expect(result.stdout).not.toContain(`${"next.".repeat(8)}value`);
  });

  const PATH =
    "interface Path<Text extends string> { value: number; next: Path<`${Text}a`> | null }\n";

  it("is checked for 8 levels where a computed tag gets longer", () => {
    const result = check(
      `${PATH}export const deeper = (): Path<"a"> => as(${getNested(9, '"9"')});\n`,
    );
    expect(result.status).toBe(0);
    expect(getReturned(result.stdout.split("\n"))).toEqual([]);
    expect(result.stdout).toContain(getNote("Path"));
  });

  it("is checked as far as the source holds the text of its computed tag", () => {
    const result = check(
      `${PATH}export const text = "${"a".repeat(12)}";
export const wrong = (): Path<"a"> => as(${getNested(12, '"12"')});
export const deeper = (): Path<"a"> => as(${getNested(13, '"13"')});
`,
    );
    expect(result.status).toBe(0);
    expect(getReturned(result.stdout.split("\n"))).toEqual([
      `wrong: an object whose ${"next.".repeat(11)}value is "12"`,
    ]);
    expect(result.stdout).toContain(getNote("Path"));
  });

  it("shares its 8 levels with the types it holds that hold it in turn", () => {
    const getLink = (name: string, next: string) =>
      `interface ${name}<T> { value: number; next: ${next}<T[]> | null; other?: ${next}<() => T> }\n`;
    const result = check(
      `${getLink("First", "Second")}${getLink("Second", "Third")}${getLink("Third", "First")}export const wrong = (): First<number> => as(${getNested(9, '"9"')});
export const deeper = (): First<number> => as(${getNested(10, '"10"')});
`,
    );
    expect(result.status).toBe(0);
    expect(getReturned(result.stdout.split("\n"))).toEqual([
      `wrong: an object whose ${"next.".repeat(8)}value is "9"`,
    ]);
    expect(result.stdout).toContain(getNote("First"));
  });

  it("is checked to the end where types without arguments lie between its levels", () => {
    const links = Array.from(
      { length: 12 },
      (_value, index) => `interface Link${index} { next: Box<Link${index + 1}> }\n`,
    );
    const result = check(`interface Box<T> { value: T }
interface Two<Left, Right> { left: Left; right: Right }
${links.join("")}interface Link12 { next: Box<Two<string, Two<string, number>>> }
export const wrong = (): Link0 => as(${"{ next: { value: ".repeat(13)}{ left: "a", right: { left: 1, right: 1 } }${" } }".repeat(13)});
`);
    expect(result.status).toBe(0);
    expect(getReturned(result.stdout.split("\n"))).toEqual([
      `wrong: an object whose ${"next.value.".repeat(13)}right.left is 1`,
    ]);
    expect(result.stdout).not.toContain("levels deep");
  });

  it.each([
    ["the program's own source", "tags.ts", true],
    ["a declaration file", "tags.d.ts", false],
  ])("steps through 12 tags that are written in %s", (_place, fileName, isFollowed) => {
    const directory = copyFixtures("passing");
    const tags = Array.from({ length: 12 }, (_value, index) => `t${index}: "t${(index + 1) % 12}"`);
    writeFileSync(join(directory, fileName), `export interface Step { ${tags.join("; ")} }\n`);
    writeFileSync(
      join(directory, "model.ts"),
      `import type { Step } from "./tags${fileName === "tags.ts" ? ".ts" : ""}";
${CAST}interface State<Tag extends keyof Step> { value: number; next: State<Step[Tag]> | null }
export const wrong = (): State<"t0"> => as(${getNested(11, '"11"')});
`,
    );
    const result = runCli(directory, ["model.ts"]);
    expect(result.status).toBe(0);
    expect(getReturned(result.stdout.split("\n"))).toEqual(
      isFollowed ? [`wrong: an object whose ${"next.".repeat(10)}value is "11"`] : [],
    );
    expect(result.stdout.includes(getNote("State"))).toBe(!isFollowed);
  });

  const GROWN = ["T[]", "{ x: T }", "readonly [T, T]", "{ y: T }", "{ z: T }", "{ w: T }"];

  it.each([
    [
      "an interface",
      4,
      `interface Wide<T> { value: number; last?: T; self?: Wide<T>; ${GROWN.map((type, index) => `${index === 0 ? "next" : `next${index}?`}: Wide<${type}> | null`).join("; ")} }`,
      getNested,
      (depth: number) => `${"next.".repeat(depth - 1)}value`,
    ],
    [
      "an alias of a tuple",
      4,
      `type Wide<T> = null | readonly [${GROWN.map((type) => `Wide<${type}>`).join(", ")}];`,
      (depth: number, last: string) =>
        `${"[".repeat(depth - 1)}${last}${", null, null, null, null, null]".repeat(depth - 1)}`,
      (depth: number) => "[0]".repeat(depth - 1),
    ],
  ])(
    "is checked for fewer levels in %s that grows in six places",
    (_name, levels, declaration, getValue, getPath) => {
      const result = check(`${declaration}
export const wrong = (): Wide<number> => as(${getValue(levels, "true")});
export const deeper = (): Wide<number> => as(${getValue(levels + 1, "true")});
`);
      expect(result.stdout.split(getNote("Wide", levels))).toHaveLength(2);
      expect(result.stdout).toContain(` whose ${getPath(levels)} is true, outside`);
      expect(result.stdout).not.toContain("deeper returns");
    },
  );

  it("is checked for 8 levels beside 4,913 types that repeat", () => {
    const steps = Array.from(
      { length: 17 },
      (_value, index) => `t${index}: "t${(index + 1) % 17}"`,
    );
    const result = check(`interface Step { ${steps.join("; ")} }
type Tag = keyof Step;
interface List<T> { value: number; next: List<T[]> | null }
interface State<First extends Tag, Second extends Tag, Third extends Tag> {
  list: List<number>;
  next0: State<Step[First], Second, Third> | null;
  next1: State<First, Step[Second], Third> | null;
  next2: State<First, Second, Step[Third]> | null;
}
const LAST = { next0: null, next1: null, next2: null };
export const wrong = (): State<"t0", "t0", "t0"> => as({ ...LAST, list: ${getNested(8, '"8"')} });
`);
    expect(getReturned(result.stdout.split("\n"))).toEqual([
      `wrong: an object whose list.${"next.".repeat(7)}value is "8"`,
    ]);
    expect(result.stdout.split(getNote("List"))).toHaveLength(2);
  });

  it("is checked to the end where 8,000 types repeat", () => {
    const steps = Array.from(
      { length: 20 },
      (_value, index) => `t${index}: "t${(index + 1) % 20}"`,
    );
    const path = Array.from({ length: 57 }, (_value, index) => `next${index % 3}`);
    const value = path.reduceRight(
      (inner, name) => `{ ...LAST, value: 1, ${name}: ${inner} }`,
      '{ ...LAST, value: "57" }',
    );
    const result = check(`interface Step { ${steps.join("; ")} }
type Tag = keyof Step;
interface State<First extends Tag, Second extends Tag, Third extends Tag> {
  value: number;
  next0: State<Step[First], Second, Third> | null;
  next1: State<First, Step[Second], Third> | null;
  next2: State<First, Second, Step[Third]> | null;
}
const LAST = { next0: null, next1: null, next2: null };
export const wrong = (): State<"t0", "t0", "t0"> => as(${value});
`);
    expect(getReturned(result.stdout.split("\n"))).toEqual([
      `wrong: an object whose ${path.join(".")}.value is "57"`,
    ]);
    expect(result.stdout).not.toContain("levels deep");
  });
});
