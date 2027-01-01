import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const readClaim = (given: string, body: string, claim: string) => {
  try {
    const source = desugar(
      `import { TLA } from "tla";
export const put = (note: ${given}): any => ${body};
TLA.contract(put, ({ args, exit }) => ${claim});
`,
      "spec.ts",
      "prove",
    );
    const spec = compileSymbolicProofSpec({ source, fileName: "/spec.ts" }).source;
    return /\nputContract[^\n]* ==\n([\s\S]*?)\n\n/.exec(spec)?.[1].trim();
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return error.message;
    throw error;
  }
};

const isProved = (given: string, body: string, claim: string) =>
  readClaim(given, body, claim) === "TRUE";

describe("the proof of a conversion that runs code of the caller", () => {
  it.each([
    ["() => void", "String(note)", "string"],
    ["() => void", "`x${note}`", "string"],
    ["() => void", '"x" + note', "string"],
    ["() => void", "Number(note)", "number"],
    ["() => void", "note == (1 as any)", "boolean"],
    ["(count: number) => number", "String(note)", "string"],
    ["[boolean, boolean]", "`${note}`", "string"],
    ["[boolean, boolean]", "Math.abs(note as any)", "number"],
    ["[boolean, boolean]", "+note", "number"],
    ["() => void", "(note as any) < 1", "boolean"],
    ["() => void", "(note as any) * 2", "number"],
    ["() => void", "-(+note)", "number"],
    ["() => void", "(note as any) * (2n as any)", "bigint"],
    ["() => void", "(note as any) >>> (note as any)", "number"],
  ])("knows only the type of the result for %s in %s", (given, body, type) => {
    expect(isProved(given, body, `!exit.ok || typeof exit.value === "${type}"`)).toBe(true);
    expect(isProved(given, body, `exit.ok && typeof exit.value === "${type}"`)).toBe(false);
  });

  it.each([
    ["() => void", "String(note)", '"() => {}"'],
    ["() => void", "Number(note)", "0"],
    ["() => void", "note == (1 as any)", "false"],
    ["() => void", "String(note) === String(note)", "true"],
    ["[boolean, boolean]", "Math.abs(note as any)", "0"],
    ["() => void", "typeof (1 + (note as any))", '"string"'],
    ["() => void", "typeof (1 + (note as any))", '"number"'],
    ["[boolean, boolean]", "typeof (1 + (note as any))", '"string"'],
  ])("doesn't know the result for %s in %s", (given, body, value) => {
    expect(isProved(given, body, `!exit.ok || exit.value === ${value}`)).toBe(false);
  });

  it.each([
    ["() => void", "-note"],
    ["() => void", "~note"],
    ["() => void", "(note as any) * (note as any)"],
    ["() => void", "(note as any) - (note as any)"],
    ["() => void", "(note as any) * (2n as any)"],
    ["() => void", "{ let count: any = note; count++; return count; }"],
    ["() => void", "{ let count: any = note; return --count; }"],
    ["[boolean, boolean]", "-note"],
    ["{ run: () => void; other: any }", "(note.run as any) * note.other"],
  ])("knows that %s may convert to a BigInt in %s", (given, body) => {
    expect(isProved(given, body, '!exit.ok || typeof exit.value === "number"')).toBe(false);
  });

  it.each(["-note", "-(-note)", "~-note", "{ let count: any = note; count++; return count; }"])(
    "knows that %s gives a number or a BigInt",
    (body) => {
      const isNumeric = 'typeof exit.value === "number" || typeof exit.value === "bigint"';
      expect(isProved("() => void", body, `!exit.ok || ${isNumeric}`)).toBe(true);
      expect(isProved("() => void", body, "!exit.ok || exit.value !== 5n")).toBe(false);
      const isBigInt = '!exit.ok || typeof exit.value === "bigint"';
      expect(isProved("() => void", body, isBigInt)).toBe(false);
    },
  );

  const divide = (operation: string) => `{
  const made: any = -note;
  if (typeof made !== "bigint") return "number";
  try { return typeof (${operation}); } catch { return "threw"; }
}`;
  const isReturning = '!exit.ok || exit.value !== "threw"';

  it.each(["/", "%", "**", "<<", ">>"])("lets %s of two BigInts throw", (operator) => {
    const body = divide(`made ${operator} made`);
    expect(isProved("() => void", body, isReturning)).toBe(false);
    expect(isProved("() => void", body, '!exit.ok || exit.value !== "bigint"')).toBe(false);
    const isKnown =
      '!exit.ok || exit.value === "number" || exit.value === "bigint" || exit.value === "threw"';
    expect(isProved("() => void", body, isKnown)).toBe(true);
  });

  it.each([
    ["made / 2n", true],
    ["made / 0n", false],
    ["made % 2n", true],
    ["made % 0n", false],
    ["made ** 2n", true],
    ["made ** -1n", false],
  ])("knows whether %s of a BigInt may throw", (operation, isSafe) => {
    expect(isProved("() => void", divide(operation), isReturning)).toBe(isSafe);
  });

  it("lets each conversion throw", () => {
    const body = `{
  String(note.run);
  try { String(note.run); } catch { return 2; }
  return 1;
}`;
    const given = "{ run: () => void }";
    expect(isProved(given, body, "!exit.ok || exit.value < 3")).toBe(true);
    expect(isProved(given, body, "!exit.ok || exit.value === 1")).toBe(false);
  });

  it.each(["unknown", "(hint: string) => string"])(
    "runs a method for the conversion that the type declares: %s",
    (method) => {
      const given = `{ item: { count: number }; held: { [Symbol.toPrimitive]: ${method} } }`;
      const body = "{ note.item.count = 5; String(note.held); return note.item.count; }";
      expect(isProved(given, body, '!exit.ok || typeof exit.value === "number"')).toBe(true);
      expect(isProved(given, body, "!exit.ok || exit.value === 5")).toBe(false);
      expect(isProved(given, "String(note.held)", "exit.ok")).toBe(false);
    },
  );

  it("runs a method for the conversion that the program puts on the prototype", () => {
    const given = "{ item: { count: number }; held: { count: number }; method: unknown }";
    const start = "Object.setPrototypeOf(note.held, { [Symbol.toPrimitive]: note.method });";
    const change = `{ ${start} note.item.count = 5; String(note.held); return note.item.count; }`;
    expect(isProved(given, change, "!exit.ok || exit.value === 5")).toBe(false);
    const attempt = `{ ${start} try { String(note.held); } catch { return 2; } return 1; }`;
    expect(isProved(given, attempt, "!exit.ok || exit.value === 1")).toBe(false);
  });

  it.each(["String(note.run)", "([] as unknown[]).concat(note.run as never)"])(
    "keeps what the function made and the caller never saw: %s",
    (use) => {
      const given = "{ run: () => void }";
      const own = `{ const made = { count: 1 }; ${use}; return made.count; }`;
      expect(isProved(given, own, "!exit.ok || exit.value === 1")).toBe(true);
      expect(isProved(given, own, "!exit.ok || exit.value === 2")).toBe(false);
    },
  );

  it.each(["Math.random()", "Date.now()", "performance.now()", "note.other"])(
    "lets == and != convert an unknown value beside %s",
    (other) => {
      for (const test of [`note.one == ${other}`, `${other} != note.one`]) {
        const body = `{ note.box.seen = 1; void (${test}); return note.box.seen; }`;
        const given = "{ one: any; other: any; box: { seen: number } }";
        expect(isProved(given, body, "!exit.ok || exit.value !== 2")).toBe(false);
      }
    },
  );

  it.each(["string", "number", "boolean"])(
    "knows that a %s beside a random value doesn't throw",
    (type) => {
      for (const join of ["`${Date.now()}${note}`", "note + `${Math.random()}`"]) {
        const body = `typeof note === "${type}" ? ${join} : ""`;
        expect(isProved("any", body, 'exit.ok && typeof exit.value === "string"')).toBe(true);
      }
    },
  );

  it.each(["object", "function", "symbol"])("lets a %s beside a random value throw", (type) => {
    const body = `typeof note === "${type}" ? \`\${Date.now()}\${note}\` : ""`;
    expect(isProved("any", body, "exit.ok")).toBe(false);
  });

  it.each([
    ["note.one == null", "exit.value === (args[0].one === null || args[0].one === undefined)"],
    ["note.one == note.one", "(exit.value || args[0].one !== args[0].one)"],
    ["typeof (note.one == note.other)", 'exit.value === "boolean"'],
    ["typeof (note.one != Math.random())", 'exit.value === "boolean"'],
  ])("knows what %s gives", (body, claim) => {
    expect(isProved("{ one: any; other: any }", body, `!exit.ok || ${claim}`)).toBe(true);
  });
});

describe("the proof of a concat with an object that may be a list", () => {
  const SPREADABLE = "{ length: number; 0: number; [Symbol.isConcatSpreadable]: boolean }";

  it.each(["object", "{}", SPREADABLE])("keeps the list's own elements before %s", (given) => {
    const first = "[1 as unknown].concat(note as never)[0]";
    expect(isProved(given, first, "!exit.ok || exit.value === 1")).toBe(true);
    expect(isProved(given, first, "!exit.ok || exit.value === 2")).toBe(false);
  });

  it.each(["object", "{}", SPREADABLE])("doesn't know how many elements %s adds", (given) => {
    const length = "([] as unknown[]).concat(note as never).length";
    expect(readClaim(given, length, "!exit.ok || exit.value >= 0")).toMatch(/_length >= 0/);
    expect(readClaim(given, length, "!exit.ok || exit.value === 1")).toMatch(/_length = 1/);
    const last = "[1 as unknown].concat(note as never, 3)[2]";
    expect(isProved(given, last, "!exit.ok || exit.value === 3")).toBe(false);
  });

  it.each(["object", SPREADABLE])("lets %s change another argument", (given) => {
    const body = `{
  note.item.count = 5;
  ([] as unknown[]).concat(note.held as never);
  return note.item.count;
}`;
    const holder = `{ item: { count: number }; held: ${given} }`;
    expect(isProved(holder, body, '!exit.ok || typeof exit.value === "number"')).toBe(true);
    expect(isProved(holder, body, "!exit.ok || exit.value === 5")).toBe(false);
  });

  it.each(["object", "{}"])("knows nothing of %s once it isn't a list", (given) => {
    const length = `{
  if (Array.isArray(note)) return 1;
  return ([] as unknown[]).concat(note as never).length;
}`;
    expect(isProved(given, length, "!exit.ok || exit.value >= 2")).toBe(false);
    expect(isProved(given, length, "!exit.ok || exit.value === 1")).toBe(false);
    const change = `{
  if (Array.isArray(note.held)) return 5;
  note.item.count = 5;
  ([] as unknown[]).concat(note.held as never);
  return note.item.count;
}`;
    const holder = `{ item: { count: number }; held: ${given} }`;
    expect(isProved(holder, change, "!exit.ok || exit.value === 5")).toBe(false);
  });

  it.each(["object", SPREADABLE])("lets %s throw as the concat reads it", (given) => {
    const first = "[1 as unknown].concat(note as never)[0]";
    expect(isProved(given, first, "exit.ok")).toBe(false);
  });
});
