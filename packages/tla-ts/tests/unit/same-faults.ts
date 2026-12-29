interface Fault {
  title: string;
  source: string;
  reason: string | undefined;
}

const BOX = `interface Box { x: number } const make = (x: number): Box => ({ x });`;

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
  {
    title: "which of a loop's objects a variable keeps",
    source: `${BOX}
      export const first = (values: number[]) => { const made = values.map(make); let last: Box | undefined; for (const box of made) last = box; let hits = 0; for (const box of made) if (box === last) hits++; return values.length > 5 && hits > 0; };
      export const second = (_values: number[]) => false;`,
    reason: "it found no proof for longer ones",
  },
  {
    title: "a change to an object that find returns",
    source: `${BOX}
      export const first = (values: number[]) => { const made = values.map(make); const found = made.find((box) => box.x === 1); if (found !== undefined && values.length > 5) found.x = 2; return made; };
      export const second = (values: number[]) => values.map(make);`,
    reason: "it found no proof for longer ones",
  },
  {
    title: "a result that holds an array and one of its objects",
    source: `${BOX}
      export const first = (values: number[]) => { if (values.length <= 5) return undefined; const made = values.map(make); const found = made.find((box) => box.x === 1); return { made, found }; };
      export const second = (values: number[]) => { if (values.length <= 5) return undefined; const made = values.map(make); const found = made.find((box) => box.x === 1); return { made, found: found && { ...found } }; };`,
    reason: "it found no proof for longer ones",
  },
  {
    title: "an array that holds the object of the step before",
    source: `${BOX}
      export const first = (values: number[]) => { const out: Box[] = []; if (values.length <= 5) return out; const made = values.map(make); let last: Box | undefined; for (const box of made) { out.push(last ?? box); last = box; } return out; };
      export const second = (values: number[]) => { const out: Box[] = []; if (values.length <= 5) return out; const made = values.map(make); let last: Box | undefined; for (const box of made) { out.push(last === undefined ? box : { x: last.x }); last = box; } return out; };`,
    reason: "it found no proof for longer ones",
  },
  {
    title: "a method that one of its arguments replaces",
    source: `
      export const first = (value: number) => { const holder = { run: (given: number) => given + 1 }; return holder.run((holder.run = (given) => given + 2, value)); };
      export const second = (value: number) => value + 2;`,
    reason: undefined,
  },
  {
    title: "an array that a later element of the literal changes",
    source: `
      export const first = () => { const own = [1]; const grow = () => { own.push(2); return 3; }; return [...own, grow()]; };
      export const second = () => [1, 2, 3];`,
    reason: undefined,
  },
  {
    title: "a call of a table's method by its name in brackets",
    source: `
      const TABLE = [1, 2]; export const grow = () => { TABLE["push"](3); };
      export const first = () => TABLE.length;
      export const second = () => 2;`,
    reason: "it doesn't model TABLE, a top-level object that can change",
  },
  {
    title: "a call of a table's method in parentheses",
    source: `
      const TABLE = [1, 2]; export const grow = () => { (TABLE.push)(3); };
      export const first = () => TABLE.length;
      export const second = () => 2;`,
    reason: "it doesn't model TABLE, a top-level object that can change",
  },
  {
    title: "a call of a table's method after a cast",
    source: `
      const TABLE = [1, 2]; export const grow = () => { TABLE.push!(3); };
      export const first = () => TABLE.length;
      export const second = () => 2;`,
    reason: "it doesn't model TABLE, a top-level object that can change",
  },
  {
    title: "a table's method as a template's tag",
    source: `
      const TABLE: unknown[] = [1, 2]; export const grow = () => { TABLE.push\`3\`; };
      export const first = () => TABLE.length;
      export const second = () => 2;`,
    reason: "it doesn't model TABLE, a top-level object that can change",
  },
  {
    title: "a function that a destructuring assignment replaces",
    source: `
      function help() { return 1; } export const change = () => { ({ help } = { help: () => 2 }); };
      export const first = () => help();
      export const second = () => 1;`,
    reason: "it doesn't model help",
  },
  {
    title: "a compared function that the file replaces",
    source: `
      export let first = () => 1; export const change = () => { first = () => 2; };
      export const second = () => 1;`,
    reason: "it doesn't model first, which can change after its declaration",
  },
  {
    title: "a compared function that the file declares twice",
    source: `
      var first = () => 1; var first = () => 2;
      export const second = () => 1; export { first };`,
    reason: "it doesn't model first, which can change after its declaration",
  },
  {
    title: "a function that another script can replace",
    source: `
      function help() { return 1; }
      const first = () => help();
      const second = () => 1;`,
    reason: "it doesn't model help, which another script can change",
  },
  {
    title: "a using declaration, which throws a TypeError",
    source: `
      export const first = (value: number) => { using held = { value }; return held.value; };
      export const second = (value: number) => value;`,
    reason: "it doesn't model using held = { value };",
  },
  {
    title: "an enum's member after a comma",
    source: `
      enum Kind { One = 1 }
      export const first = () => { let count = 0; const kind = (count++, Kind).One; return count + kind; };
      export const second = () => 1;`,
    reason: "it doesn't model Kind",
  },
  {
    title: "an array that holds itself",
    source: `
      export const first = () => { const own: unknown[] = []; own.push(own); return own; };
      export const second = () => { const own: unknown[] = []; own.push(own); return own; };`,
    reason: "it doesn't model an object that holds itself",
  },
  {
    title: "a this parameter, which takes no argument",
    source: `
      function help(this: unknown, value?: number) { return value; }
      export const first = (value: number) => help(value);
      export const second = (_value: number) => undefined;`,
    reason: "it doesn't model this: unknown",
  },
  {
    title: "a callback that isn't a function, for an array that can be empty",
    source: `
      export const first = () => { [].forEach(null as never); return 0; };
      export const second = () => 0;`,
    reason: "it doesn't model [].forEach(null as never)",
  },
  {
    title: "a method of null, which throws before its arguments run",
    source: `
      const fail = (): number => { throw new Error("low"); };
      export const first = (values: number[] | null) => values!.includes(fail());
      export const second = (values: number[] | null) => fail();`,
    reason: "it doesn't model the TypeError that Node throws for values!.includes",
  },
  {
    title: "a class that Node doesn't have, which throws before its arguments run",
    source: `/// <reference lib="dom" />
      const fail = (): string => { throw new Error("low"); };
      export const first = () => { new Worker(fail()); };
      export const second = () => { fail(); };`,
    reason: "it doesn't model new Worker(fail())",
  },
  {
    title: "an object that Node doesn't have, which throws before its arguments run",
    source: `/// <reference lib="dom" />
      const fail = (): string => { throw new Error("low"); };
      export const first = () => { document.getElementById(fail()); };
      export const second = () => { fail(); };`,
    reason: "it doesn't model document.getElementById(fail())",
  },
  {
    title: "a copy of a function that has a property",
    source: `
      const make = () => 1;
      make.count = 1;
      export const first = () => ({ ...make });
      export const second = () => ({});`,
    reason: "it doesn't model ...make",
  },
];
