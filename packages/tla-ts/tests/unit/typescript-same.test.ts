import { describe, expect, it } from "vite-plus/test";
import { createSameHarness, observeInNode } from "./same-harness";

interface Case {
  title: string;
  source: string;
  given: string[];
}

const USER = `interface User { id: string; name: string; isActive: boolean; address: { city: string } | null }`;

const ITEM = `interface Item { price: number; count: number; note?: string }`;

const USERS = `[{ id: "a", name: "Ann", isActive: true, address: null }, { id: "b", name: "Bo", isActive: false, address: { city: "Oslo" } }, { id: "a", name: "Cy", isActive: true, address: { city: "" } }]`;

const CASES: Case[] = [
  {
    title: "the order of a commutative sum",
    source: `
      export const first = (left: number, right: number, last: number) => left + right + last;
      export const second = (left: number, right: number, last: number) => right + left + last;
      export const wrong = (left: number, right: number, last: number) => left + (right + last);`,
    given: ["0.1, 0.2, 0.3", "NaN, 1, 2", "-0, -0, -0", "1e308, 1e308, -1e308"],
  },
  {
    title: "a clamp",
    source: `
      export const first = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
      export function second(value: number, low: number, high: number) { const raised = Math.max(low, value); return Math.min(high, raised); }
      export const wrong = (value: number, low: number, high: number) => (value < low ? low : value > high ? high : value);`,
    given: ["5, 0, 3", "NaN, 0, 3", "-0, 0, 3", "1, 3, 0"],
  },
  {
    title: "a switch that falls through",
    source: `
      export const first = (code: number) => { let text = ""; switch (code) { case 1: text += "a"; case 2: text += "b"; break; case 3: text += "c"; default: text += "d"; } return text; };
      export const second = (code: number) => { if (code === 1) return "ab"; if (code === 2) return "b"; return code === 3 ? "cd" : "d"; };
      export const wrong = (code: number) => { let text = ""; switch (code) { case 1: text += "a"; break; case 2: text += "b"; break; case 3: text += "c"; default: text += "d"; } return text; };`,
    given: ["1", "2", "3", "4", "NaN"],
  },
  {
    title: "an optional chain and a default",
    source: `${USER}
      export const first = (user: User) => user.address?.city ?? "none";
      export const second = (user: User) => { const { address } = user; return address === null ? "none" : address.city; };
      export const wrong = (user: User) => user.address?.city || "none";`,
    given: [
      `{ id: "", name: "", isActive: true, address: null }`,
      `{ id: "", name: "", isActive: true, address: { city: "" } }`,
    ],
  },
  {
    title: "an optional property, absent or undefined",
    source: `${ITEM}
      export const first = (item: Item) => ({ ...item, count: item.count + 1 });
      export const second = (item: Item) => { const copy = { ...item }; copy.count += 1; return copy; };
      export const wrong = (item: Item) => ({ price: item.price, count: item.count + 1, note: item.note });`,
    given: ["{ price: 1, count: 2 }", `{ price: 1, count: 2, note: "x" }`],
  },
  {
    title: "a parameter's default",
    source: `
      export const first = (value: number, by = 2) => value * by;
      export const second = (value: number, by?: number) => value * (by ?? 2);
      export const wrong = (value: number, by?: number) => value * (by || 2);`,
    given: ["3", "3, 0", "3, undefined", "-1, 0"],
  },
  {
    title: "the order of keys",
    source: `${ITEM}
      export const first = (item: Item) => ({ price: item.price, count: item.count });
      export const second = ({ count, price }: Item) => ({ price, count });
      export const wrong = (item: Item) => ({ count: item.count, price: item.price });`,
    given: ["{ price: 1, count: 2 }"],
  },
  {
    title: "an argument returned and a copy of it",
    source: `${ITEM}
      export const first = (item: Item) => item;
      export const second = (item: Item) => (item.count > 0 ? item : item);
      export const wrong = (item: Item) => ({ ...item });`,
    given: ["{ price: 1, count: 2 }"],
  },
  {
    title: "one object twice and two objects",
    source: `${ITEM}
      export const first = (item: Item) => { const made = { ...item }; return [made, made]; };
      export const second = (item: Item) => { const { ...made } = item; const list = [made]; list.push(made); return list; };
      export const wrong = (item: Item) => [{ ...item }, { ...item }];`,
    given: ["{ price: 1, count: 2 }"],
  },
  {
    title: "an error's class and message",
    source: `
      export const first = (value: number) => { if (value < 0) throw new RangeError(\`bad \${value}\`); return value; };
      export const second = (value: number) => { const fail = (text: string) => { throw new RangeError(text); }; if (value < 0) fail("bad " + value); return value; };
      export const wrong = (value: number) => { if (value < 0) throw new Error(\`bad \${value}\`); return value; };`,
    given: ["-1", "0", "NaN"],
  },
  {
    title: "values of several kinds",
    source: `
      export const first = (value: number | string | null) => { if (value === null) return -1; return typeof value === "string" ? value.length : value; };
      export const second = (value: number | string | null) => { if (typeof value === "number") return value; if (value) return value.length; return value === "" ? 0 : -1; };
      export const wrong = (value: number | string | null) => { if (!value) return -1; return typeof value === "string" ? value.length : value; };`,
    given: ["null", `""`, `"ab"`, "0", "NaN"],
  },
  {
    title: "a union told apart by its kind",
    source: `
      type Shape = { kind: "square"; side: number } | { kind: "rect"; width: number; height: number };
      export const first = (shape: Shape) => { switch (shape.kind) { case "square": return shape.side * shape.side; case "rect": return shape.width * shape.height; } };
      export const second = (shape: Shape) => { if (shape.kind === "rect") { const { width, height } = shape; return height * width; } return shape.side * shape.side; };
      export const wrong = (shape: Shape) => (shape.kind === "square" ? shape.side + shape.side : shape.width * shape.height);`,
    given: [`{ kind: "square", side: 3 }`, `{ kind: "rect", width: 2, height: 5 }`],
  },
  {
    title: "a table of constants",
    source: `
      const RATES = { low: 0.1, high: 0.5 };
      export const first = (level: "low" | "high", value: number) => RATES[level] * value;
      export const second = (level: "low" | "high", value: number) => value * (level === "low" ? 0.1 : 0.5);
      export const wrong = (level: "low" | "high", value: number) => value / (level === "low" ? 10 : 2);`,
    given: [`"low", 3`, `"high", 3`, `"low", NaN`],
  },
  {
    title: "strings compared by code unit",
    source: `
      export const first = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
      export const second = (left: string, right: string) => (left === right ? 0 : right > left ? -1 : 1);
      export const wrong = (left: string, right: string) => (left.length < right.length ? -1 : left > right ? 1 : 0);`,
    given: [`"a", "b"`, `"b", "a"`, `"\\uD800", "\\uFFFF"`, `"", ""`],
  },
  {
    title: "a push through another name for the array",
    source: `
      export const first = (value: number) => { const out: number[] = []; const alias = out; alias.push(value); return out; };
      export const second = (value: number) => [value];
      export const wrong = (_value: number): number[] => [];`,
    given: ["1", "-0"],
  },
  {
    title: "a closure that reads a variable changed after it was made",
    source: `
      export const first = (value: number) => { let low = 1; const isLow = () => value < low; low = 2; return isLow(); };
      export const second = (value: number) => value < 2;
      export const wrong = (value: number) => value < 1;`,
    given: ["0", "1", "2"],
  },
  {
    title: "a sum of an array of any length",
    source: `${ITEM}
      export const first = (items: Item[]) => { let sum = 0; for (const { price, count } of items) sum += price * count; return sum; };
      export const second = (items: Item[]) => items.reduce((sum, item) => sum + item.count * item.price, 0);
      export const wrong = (items: Item[]) => items.reduce((sum, item) => item.count * item.price - sum, 0);`,
    given: ["[]", "[{ price: 0.1, count: 3 }, { price: 0.2, count: 1 }]"],
  },
  {
    title: "a share of the final total and of the running one",
    source: `
      export const first = (values: number[]) => { const total = values.reduce((sum, value) => sum + value, 0); return values.map((value) => value / total); };
      export const second = (values: number[]) => { let total = 0; for (const value of values) total += value; const out: number[] = []; for (const value of values) out.push(value / total); return out; };
      export const wrong = (values: number[]) => { let total = 0; const out: number[] = []; for (const value of values) { total += value; out.push(value / total); } return out; };`,
    given: ["[]", "[1, 3]", "[0]"],
  },
  {
    title: "a filter and a map against one loop",
    source: `${USER}
      export const first = (users: User[]) => users.filter((user) => user.isActive).map((user) => ({ name: user.name, city: user.address?.city }));
      export const second = (users: User[]) => { const out: { name: string; city: string | undefined }[] = []; for (const user of users) { if (!user.isActive) continue; const { name, address } = user; out.push({ name, city: address === null ? undefined : address.city }); } return out; };
      export const wrong = (users: User[]) => users.map((user) => ({ name: user.name, city: user.address?.city })).filter((user) => user.city !== undefined);`,
    given: ["[]", USERS],
  },
  {
    title: "the element that find returns",
    source: `${USER}
      export const first = (users: User[], id: string) => users.find((user) => user.id === id);
      export const second = (users: User[], id: string) => { for (const user of users) if (user.id === id) return user; return undefined; };
      export const wrong = (users: User[], id: string) => { let found: User | undefined; for (const user of users) if (user.id === id) found = user; return found; };`,
    given: [`[], "a"`, `${USERS}, "a"`, `${USERS}, "z"`],
  },
  {
    title: "some and every",
    source: `
      export const first = (values: readonly number[]) => values.every((value) => value >= 0);
      export const second = (values: readonly number[]) => !values.some((value) => !(value >= 0));
      export const wrong = (values: readonly number[]) => !values.some((value) => value < 0);`,
    given: ["[]", "[1, 2]", "[1, -1]", "[NaN]"],
  },
  {
    title: "an error thrown from a loop",
    source: `
      export const first = (values: number[]) => { for (const value of values) if (value < 0) throw new RangeError(\`bad \${value}\`); return values.length; };
      export const second = (values: number[]) => { const bad = values.find((value) => value < 0); if (bad !== undefined) throw new RangeError("bad " + bad); let count = 0; for (const _value of values) count++; return count; };
      export const wrong = (values: number[]) => { let bad: number | undefined; for (const value of values) if (value < 0) bad = value; if (bad !== undefined) throw new RangeError("bad " + bad); return values.length; };`,
    given: ["[]", "[1, -2, -3]", "[NaN]"],
  },
  {
    title: "a loop that returns, throws or breaks, whichever comes first",
    source: `
      export const first = (values: number[]) => { for (const value of values) { if (value === 0) break; if (value === 1) return "one"; if (value === 2) throw new Error("two"); } return "none"; };
      export const second = (values: number[]) => { for (const value of values) { if (value === 2) throw new Error("two"); if (value === 1) return "one"; if (value === 0) break; } return "none"; };
      export const wrong = (values: number[]) => { if (values.includes(2)) throw new Error("two"); for (const value of values) { if (value === 1) return "one"; if (value === 0) break; } return "none"; };`,
    given: ["[]", "[0, 1, 2]", "[1, 2, 0]", "[2, 1]", "[3, 1]", "[4]"],
  },
  {
    title: "arrays joined in order",
    source: `
      export const first = (left: number[], right: number[], last: number) => [...left, ...right, last];
      export const second = (left: number[], right: number[], last: number) => { const out = left.concat(right); out.push(last); return out; };
      export const wrong = (left: number[], right: number[], last: number) => [...right, ...left, last];`,
    given: ["[], [], 1", "[1, 2], [3], 4"],
  },
  {
    title: "a push that forEach drops the result of",
    source: `
      export const first = (values: number[]) => { const out: number[] = []; values.forEach((value) => out.push(value + 1)); return out; };
      export const second = (values: number[]) => values.map((value) => 1 + value);
      export const wrong = (values: number[]) => values.map((value) => value + 1).filter((value) => value === value);`,
    given: ["[]", "[1, NaN]"],
  },
];

describe("the comparison of two functions", () => {
  const harness = createSameHarness();

  for (const pair of CASES) {
    it(`proves ${pair.title} the same`, async () => {
      for (const [first, second] of await observeInNode(
        pair.source,
        ["first", "second"],
        pair.given,
      )) {
        expect(first).toEqual(second);
      }
      expect((await harness.compare(pair.source, "first", "second")).kind).toBe("same");
    });

    it(`tells a wrong version of ${pair.title} apart`, async () => {
      const found = await harness.compare(pair.source, "first", "wrong");
      if (found.kind !== "different") throw new TypeError(`${pair.title}: ${found.kind}`);
      const [[first, wrong]] = await observeInNode(pair.source, ["first", "wrong"], [found.given]);
      expect(first).not.toEqual(wrong);
      expect([first[0], wrong[0]]).toEqual([found.replay.left.text, found.replay.right.text]);
    });
  }

  it("finds a small input", async () => {
    const source = `
      export const first = (value: number) => Math.abs(value);
      export const second = (value: number) => (value < 0 ? -value : value);`;
    expect(await harness.compare(source, "first", "second")).toEqual({
      kind: "different",
      given: "-0",
      replay: {
        left: { text: "returns 0", identities: "" },
        right: { text: "returns -0", identities: "" },
      },
    });
  });

  it("tells members of a union apart when find returns one", async () => {
    const source = `
      type Shape = { kind: "square"; side: number } | { kind: "rect"; width: number; height: number };
      export const first = (shapes: Shape[]) => { const found = shapes.find((shape) => shape.kind === "rect"); return found?.kind === "rect" ? found.width : 0; };
      export const second = (shapes: Shape[]) => { for (const shape of shapes) if (shape.kind === "rect") return shape.height; return 0; };`;
    expect((await harness.compare(source, "first", "second")).kind).toBe("different");
  });
});

describe("the assumptions of a proof", () => {
  const harness = createSameHarness();

  const getAssumptions = async (body: string, other: string) => {
    const source = `${ITEM}\nexport const first = ${body};\nexport const second = ${other};`;
    const found = await harness.compare(source, "first", "second");
    if (found.kind !== "same") throw new TypeError(`${body} differs from ${other}`);
    return [...found.assumptions].sort();
  };

  it("has none for primitive arguments", async () => {
    expect(await getAssumptions("(left: number) => left", "(right: number) => right")).toEqual([]);
  });

  it("has plain objects for a property that is read", async () => {
    expect(
      await getAssumptions("(item: Item) => item.price", "({ price }: Item) => price"),
    ).toEqual(["plain"]);
  });

  it("has the declared properties for a spread alone", async () => {
    expect(
      await getAssumptions(
        "(item: Item) => ({ ...item })",
        "(item: Item) => { const { ...copy } = item; return copy; }",
      ),
    ).toEqual(["declared", "plain"]);
  });

  it("has arrays without holes for a loop", async () => {
    expect(
      await getAssumptions(
        "(values: number[]) => values.slice()",
        "(values: number[]) => [...values]",
      ),
    ).toEqual(["dense", "plain"]);
  });

  it("has objects that aren't functions for typeof", async () => {
    expect(
      await getAssumptions(
        `(item: Item | null) => typeof item === "object"`,
        "(item: Item | null) => item === null || true",
      ),
    ).toEqual(["object"]);
  });

  it("has the narrower type when the functions take different ones", async () => {
    expect(
      await getAssumptions("(value: number | string) => value", "(value: number) => value"),
    ).toEqual(["narrow"]);
  });
});
