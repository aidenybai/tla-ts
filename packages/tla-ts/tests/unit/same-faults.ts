interface Fault {
  title: string;
  source: string;
  reason: string | undefined;
}

export const FAULTS: Fault[] = [
  {
    title: "a loop that returns or throws, whichever comes first",
    source: `
      export const first = (values: number[]) => { for (const value of values) { if (value + 0.25 === 7) return "one"; if (value + 0.25 === 9) throw new Error("two"); } return "none"; };
      export const second = (values: number[]) => { for (const value of values) if (value + 0.25 === 7) return "one"; for (const value of values) if (value + 0.25 === 9) throw new Error("two"); return "none"; };`,
    reason: undefined,
  },
  {
    title: "the element that a loop over a union of arrays returns",
    source: `
      const isWanted = (value: number | boolean) => typeof value === "number" && value + 0.25 === 7;
      export const first = (values: number[] | boolean[]) => { for (const value of values) if (isWanted(value)) return value; return undefined; };
      export const second = (values: number[] | boolean[]) => { let isFound = false; for (const value of values) if (isWanted(value)) isFound = true; if (isFound) for (const value of values) return value; return undefined; };`,
    reason: undefined,
  },
  {
    title: "the member of a union of object types that find returns",
    source: `
      type Move = { kind: "left"; left: number } | { kind: "right"; right: number };
      export const first = (moves: Move[]) => { const found = moves.find((move) => move.kind === "right"); return found && { ...found }; };
      export const second = (moves: Move[]) => { const found = moves.find((move) => move.kind === "right"); return found && { kind: found.kind, left: (found as { left?: number }).left }; };`,
    reason: "it doesn't model a property that a type leaves out: left",
  },
  {
    title: "a variable written before its declaration, which throws a ReferenceError",
    source: `
      export const first = (value: number) => { const set = () => { late = 2; }; if (value > 0) set(); let late = 1; return late; };
      export const second = (_value: number) => 1;`,
    reason: "it doesn't model using late before its declaration",
  },
  {
    title: "two arguments that one dotted path could name",
    source: `
      interface Held { value: number }
      export const first = (given: { "a.b": Held; a: { b: Held } }) => given["a.b"];
      export const second = (given: { "a.b": Held; a: { b: Held } }) => given.a.b;`,
    reason: undefined,
  },
  {
    title: "a call of an optional chain in parentheses, which throws a TypeError",
    source: `
      interface Held { get: (value: number) => number }
      const make = (value: number): Held | undefined => (value > 0 ? { get: (inner) => inner } : undefined);
      export const first = (value: number) => (make(value)?.get)(1);
      export const second = (value: number) => (value > 0 ? 1 : undefined);`,
    reason: "it doesn't model (make(value)?.get)(1)",
  },
  {
    title: "the length that push returns to a forEach of the program's own",
    source: `
      export const first = (value: number) => { const out: number[] = []; const list = { forEach: (visit: (value: number) => unknown) => visit(value) }; return list.forEach((inner) => out.push(inner)); };
      export const second = (_value: number) => undefined;`,
    reason: "it doesn't model the length that push returns",
  },
  {
    title: "a nullish value taken apart, which throws a TypeError",
    source: `
      export const first = (value: { name: string } | null) => { const { ...rest } = value!; return rest; };
      export const second = (value: { name: string } | null) => ({ ...value });`,
    reason: "it doesn't model { ...rest }",
  },
];
