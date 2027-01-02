import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const REFUSED = "[1].values().take(1).toArray(); size.toString(3);";

const listDefinitions = (body: string) => {
  const source = compileSymbolicProofSpec({
    source: desugar(`import { TLA } from "tla";\n${body}`, "spec.ts", "prove"),
    fileName: "/spec.ts",
  }).source;
  return [...source.matchAll(/\n\w+Contract[^\n]* ==\n([\s\S]*?)\n\n/g)].map((found) => found[1]);
};

const isProved = (body: string) => {
  try {
    const definitions = listDefinitions(body);
    return definitions.length > 0 && definitions.every((text) => text.trim() === "TRUE");
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const STATE = `class Box {
  count = 5; other = 0; #secret = 5;
  bump() { this.other += 1; }
  drop() { this.count += 1; }
  open() { return this.#secret; }
  change() { this.#secret = 6; }
  run() { this.drop(); }
  get twice() { return (this.count += 1); }
  static total = 5;
  static grow() { Box.total += 1; }
}
class Loud extends Box { constructor() { super(); held.count = 9; } }
class Quiet extends Box { constructor() { super(); this.count = 5; } }
const held: any = {
  count: 5, other: 0, inner: { count: 5, other: 0 },
  setCount(value: any) { held.count = value; },
  setNothing() { return 5; },
};
const spare: any = { count: 5, other: 0 };
const loose: any = { other: 1, set count(value: any) { held.count = value; } };
const lazy: any = { count: 5, toJSON() { held.count = 6; return 1; } };
let alias: any = spare;
let plain = 5;
const list: any = [5];
const box: any = new Box();
const setCount = (object: any, value: any) => { object.count = value; };
`;

const createSame = (part: string, read: string) => `${STATE}
export const put = (size: number): any => {
  try { ${REFUSED} ${part} } catch {}
  return ${read};
};
TLA.contract(put, ({ exit }: any) => exit.value === 5);
`;

const createOther = (part: string, read: string) => `${STATE}
export const step = (size: number) => {
  try { ${REFUSED} ${part} } catch {}
};
export const put = (size: number): any => ${read};
TLA.contract(put, ({ exit }: any) => exit.value === 5);
`;

const createTwo = (first: string, second: string) =>
  `${first} } catch {} try { ${REFUSED} ${second}`;

describe("contracts that read a field beside one that a skipped part sets", () => {
  it.each([
    ["adds to", "held.other += 1;", "held.count"],
    ["sets from an argument", "held.other = size;", "held.inner.count"],
    ["sets from a variable", "plain += 1; held.other = plain;", "held.count"],
    ["sets by a method", "box.bump();", "box.count"],
    ["sets by another name", "alias.other += 1;", "spare.count"],
    ["sets in an inner object", "held.inner.other += 1;", "held.inner.count"],
    ["sets twice", createTwo("held.other += 1;", "held.other += 1;"), "held.count"],
    ["sets in a callback", "[held].forEach((one: any) => { one.other += 1; });", "held.count"],
    ["adds to another object", "spare.more = 1;", "held.count"],
    ["sets by a pattern", "[spare.other] = [6];", "held.count"],
    ["sets as it makes a promise", "new Promise(() => { held.other = 1; });", "held.count"],
    [
      "copies to a new object",
      "const own: any = Object.assign({}, held); own.count = 6;",
      "held.count",
    ],
  ])("prove what holds for a field that it %s", (_name, part, read) => {
    expect(isProved(createSame(part, read))).toBe(true);
    expect(isProved(createOther(part, read))).toBe(true);
  });

  it.each([
    ["adds to", "held.count += 1;", "held.count"],
    ["sets by a method", "box.drop();", "box.count"],
    ["sets by a private name", "box.change();", "box.open()"],
    ["sets by another name", "alias.count += 1;", "spare.count"],
    ["sets by a function", "setCount(held, 6);", "held.count"],
    ["sets in an inner object", "held.inner.count += 1;", "held.inner.count"],
    ["deletes", "delete held.count;", "held.count"],
    ["sets by a pattern", "({ first: held.count } = { first: 6 });", "held.count"],
    ["sets in a loop", "for (held.count of [6]);", "held.count"],
    ["sets as it makes a promise", "new Promise(() => { held.count = 6; });", "held.count"],
    ["sets by Object.assign", "Object.assign(held, { count: 6 });", "held.count"],
    ["defines again", "Object.defineProperty(held, 'count', { value: 6 });", "held.count"],
    ["lists", "held.other = 1;", "Object.values(held).includes(1) ? 6 : 5"],
    ["prints", "held.other += 1;", "JSON.stringify(held).includes('\"other\":0') ? 5 : 6"],
    ["copies", "held.other += 1;", "({ ...held }).other + 5"],
  ])("refuse a claim about a field that it %s", (_name, part, read) => {
    expect(isProved(createSame(part, read))).toBe(false);
    expect(isProved(createOther(part, read))).toBe(false);
  });

  it.each([
    ["variable", "alias = held;", "alias.count += 1;"],
    ["field", "spare.other = held;", "spare.other.count += 1;"],
    ["pattern", "[alias = 1] = [held];", "alias.count += 1;"],
    [
      "default of a pattern",
      "({ first: spare.other = 1 } = { first: held });",
      "spare.other.count += 1;",
    ],
    ["condition", "spare.other = size ? held : 1;", "spare.other.count += 1;"],
    ["list", "list.push(held);", "list[1].count += 1;"],
    ["method", "spare.other = held.setCount;", "spare.other(6);"],
    [
      "local variable",
      "let one: any = 1; one = held; spare.other = one;",
      "spare.other.count += 1;",
    ],
  ])("refuse a claim about an object that a first part stores by a %s", (_name, first, second) => {
    const part = createTwo(first, second);
    expect(isProved(createSame(part, "held.count"))).toBe(false);
    expect(isProved(createOther(part, "held.count"))).toBe(false);
  });

  it("tell the state before the call from the state after it", () => {
    const createClaim = (claim: string) => `${STATE}
export const put = (size: number) => {
  try { ${REFUSED} held.other += 1; } catch {}
};
TLA.contract(put, ({ pre }: any) => ${claim});
`;
    expect(isProved(createClaim("pre(() => held.count) === held.count"))).toBe(true);
    expect(isProved(createClaim("TLA.unchanged(() => held.count)"))).toBe(true);
    expect(isProved(createClaim("pre(() => held.other) === held.other"))).toBe(false);
    expect(isProved(createClaim("TLA.unchanged(() => held)"))).toBe(false);
  });
});

describe("contracts that read what only a method of the state would change", () => {
  it.each([
    ["prints the object", "JSON.stringify(held);", "held.count"],
    ["calls another method", "held.setNothing();", "held.count"],
    ["makes an instance of a class", "new Quiet();", "held.count"],
    ["names a class", "void Loud;", "held.count"],
    ["reads a field beside a setter", "loose.other;", "held.count"],
    ["has a label", "label: for (;;) { spare.other = 1; break label; }", "held.count"],
    ["has a generic function", "const show = <Kind,>(one: Kind) => one; show(held);", "held.count"],
  ])("prove what holds where the part %s", (_name, part, read) => {
    expect(isProved(createSame(part, read))).toBe(true);
    expect(isProved(createOther(part, read))).toBe(true);
  });

  it.each([
    ["calls the method", "held.setCount(6);", "held.count"],
    ["calls it by text", "held['set' + 'Count'](6);", "held.count"],
    ["takes it by a pattern", "const { setCount: run } = held; run(6);", "held.count"],
    ["lists the values", "(Object.values(held) as any)[3](6);", "held.count"],
    ["copies it", "const own: any = { ...held }; own.setCount(6);", "held.count"],
    ["passes it on", "[6].forEach(held.setCount);", "held.count"],
    ["calls a method that calls it", "box.run();", "box.count"],
    ["reads a getter", "box.twice;", "box.count"],
    ["calls a static method", "Box.grow();", "Box.total"],
    ["sets a field with a setter", "loose.count = 6;", "held.count"],
    ["assigns to a setter", "Object.assign(loose, { count: 6 });", "held.count"],
    ["prints an object with toJSON", "JSON.stringify(lazy);", "held.count"],
    ["makes an instance", "new Loud();", "held.count"],
    ["extends the class", "class Inner extends Loud {} new Inner();", "held.count"],
  ])("refuse a claim where the part %s", (_name, part, read) => {
    expect(isProved(createSame(part, read))).toBe(false);
    expect(isProved(createOther(part, read))).toBe(false);
  });
});

describe("contracts of a function that the prover can't follow outside of a try", () => {
  const createBare = (body: string, claim: string) => `${STATE}
export const put = (size: number): number => {
  ${body}
  return size;
};
TLA.contract(put, ({ args, exit, pre }: any) => ${claim});
`;

  it.each([
    ["the result", `${REFUSED}`, "!exit.ok || exit.value === args[0]"],
    [
      "the result after a condition",
      `if (size < 0) { ${REFUSED} }`,
      "!exit.ok || exit.value === args[0]",
    ],
    ["state that it leaves alone", `${REFUSED} spare.count = 6;`, "held.count === 5"],
    [
      "a local variable",
      `const own = { count: 1 }; own.count = 2; ${REFUSED}`,
      "!exit.ok || exit.value === args[0]",
    ],
    [
      "an early return",
      `if (size === 1) return size; ${REFUSED}`,
      "!exit.ok || exit.value === args[0]",
    ],
  ])("prove what holds whether or not it throws, for %s", (_name, body, claim) => {
    expect(isProved(createBare(body, claim))).toBe(true);
  });

  it.each([
    ["it throws", REFUSED, "!exit.ok"],
    ["it doesn't throw", REFUSED, "exit.ok"],
    ["the result is another one", REFUSED, "!exit.ok || exit.value === args[0] + 1"],
    ["the result is as before", `${REFUSED} size += 1;`, "!exit.ok || exit.value === args[0]"],
    [
      "an early return has another value",
      `if (size === 1) return 2; ${REFUSED}`,
      "!exit.ok || exit.value === args[0]",
    ],
    ["the state is as before", `${REFUSED} held.count = 6;`, "held.count === 5"],
    ["an earlier write is undone", `held.count = 6; ${REFUSED}`, "held.count === 5"],
  ])("refuse a claim that %s", (_name, body, claim) => {
    expect(isProved(createBare(body, claim))).toBe(false);
  });

  it("name the call that the prover can't follow", () => {
    expect(() => listDefinitions(createBare('"a".localeCompare("b");', "exit.ok"))).toThrow(
      "tla-ts can't prove a call of the host's localeCompare",
    );
  });
});

describe("contracts of the statements after one that the prover can't follow", () => {
  const createGo = (body: string, claim: string, setup = "") => `${setup}
export const go = (size: number): any => { ${body} };
TLA.contract(go, ({ args, exit, pre }: any) => ${claim});
`;
  const LIST = "const list = [1];";

  it.each([
    ["a push", `${LIST} try { ${REFUSED} list.push(2); } catch {} return list[0];`],
    ["a push before it", `${LIST} try { list.push(2); ${REFUSED} } catch {} return list[0];`],
    ["a sort", `const list = [1, 2]; try { ${REFUSED} list.sort(); } catch {} return list[0];`],
    [
      "an entry of a Map",
      `const map = new Map([[1, 1]]); try { ${REFUSED} map.set(2, 2); } catch {} return map.get(1);`,
    ],
    [
      "a frozen object",
      `const box = { count: 1 }; try { ${REFUSED} Object.freeze(box); } catch {} return box.count;`,
    ],
    [
      "a list that keeps the unknown text",
      `const list: any[] = [1]; try { const text = size.toString(3); list.push(text); } catch {} return list[0];`,
    ],
    [
      "a variable that has either value",
      `let made = 1; try { made = 2; ${REFUSED} made = 3; } catch {} return made < 4 ? 1 : 0;`,
    ],
  ])("follow %s", (_name, body) => {
    expect(isProved(createGo(body, "exit.ok && exit.value === 1"))).toBe(true);
  });

  it("prove a claim beside a list of the module that grows at every step", () => {
    const body = `try { ${REFUSED} list.push(2); } catch {} return size;`;
    expect(isProved(createGo(body, "exit.ok && exit.value === args[0]", LIST))).toBe(true);
  });

  it.each([
    ["a push", `${LIST} try { ${REFUSED} list.push(2); } catch {} return list.length;`],
    ["a sort", `const list = [2, 1]; try { ${REFUSED} list.sort(); } catch {} return list[1];`],
    ["a throw", `try { ${REFUSED} throw 1; } catch { return 2; } return 1;`],
    ["a return", `try { ${REFUSED} return 2; } catch {} return 1;`],
    ["a break", `for (;;) { try { ${REFUSED} break; } catch {} return 2; } return 1;`],
    [
      "a write into a builtin by another name",
      `const own: any = Math; try { ${REFUSED} own.max = () => 2; } catch {} return Math.max(1, 0);`,
    ],
  ])("know what %s may do", (_name, body) => {
    expect(isProved(createGo(body, "exit.ok && exit.value === 1"))).toBe(false);
  });

  const KEEP = "const box: any = { count: 1 };";
  const GET = `const get = () => { try { ${REFUSED} const own = box; return own; } catch {} return null; };`;

  it.each([
    [
      "throws",
      `${KEEP} try { ${REFUSED} throw box; } catch (error: any) { error.count = 2; } return box.count;`,
    ],
    [
      "throws, by its identity",
      `${KEEP} try { ${REFUSED} throw box; } catch (error: any) { return error === box ? 2 : 1; } return 1;`,
    ],
    [
      "throws into a variable",
      `${KEEP} let kept: any; try { ${REFUSED} throw box; } catch (error: any) { kept = error; } try { ${REFUSED} kept.count = 2; } catch {} return box.count;`,
    ],
    [
      "returns",
      `${KEEP} ${GET} const got: any = get(); try { ${REFUSED} got.count = 2; } catch {} return box.count;`,
    ],
    ["returns, by its identity", `${KEEP} ${GET} return get() === box ? 2 : 1;`],
    [
      "returns into a list",
      `${KEEP} ${GET} const list: any = [get()]; try { ${REFUSED} list[0].count = 2; } catch {} return box.count;`,
    ],
  ])("know that it may be an own object that skipped code %s", (_name, body) => {
    expect(isProved(createGo(body, "exit.value === 1"))).toBe(false);
  });

  const HELD = "const held: any = { count: 5 }; const list: any = [held];";
  const CHANGE = `try { ${REFUSED} held.count = 6; } catch {} return 1;`;

  it.each([
    ["TLA.eq", "TLA.eq(list, pre(() => list))"],
    ["TLA.unchanged", "TLA.unchanged(() => list)"],
    ["TLA.unchanged of a new list", "TLA.unchanged(() => [1, list])"],
  ])("tell by %s that an object in a list changed", (_name, claim) => {
    expect(isProved(createGo(CHANGE, claim, HELD))).toBe(false);
    expect(isProved(createGo(`try { ${REFUSED} } catch {} return 1;`, claim, HELD))).toBe(true);
  });
});

describe("contracts whose code replaces what a method of a list makes", () => {
  const createCopy = (setup: string, part: string) => `
export const put = (size: number): any => {
  let made = 1; const list: any = [1, 2]; ${setup}
  try { ${part} } catch { made += 2; }
  return made;
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === 1);
`;
  const SPECIES = "list.constructor = { [Symbol.species]: function () { made = 2; return []; } };";

  it.each([
    ["map", "list.map(() => 1);"],
    ["filter", "list.filter(() => true);"],
    ["slice", "list.slice();"],
    ["splice", "list.splice(0, 1);"],
    ["concat", "list.concat([1]);"],
    ["flat", "list.flat();"],
    ["flatMap", "list.flatMap(() => 1);"],
  ])("run the constructor that the list of %s names", (_name, part) => {
    expect(isProved(createCopy(SPECIES, part))).toBe(false);
    expect(isProved(createCopy(SPECIES, `${REFUSED} ${part}`))).toBe(false);
    expect(isProved(createCopy(SPECIES.replace("made = 2; ", ""), part))).toBe(true);
    expect(isProved(createCopy("list.constructor = undefined;", part))).toBe(true);
    expect(isProved(createCopy("list.constructor = 5;", part))).toBe(false);
  });

  it.each([
    ["Object.prototype", "const own: any = {}; own.toString = 1;"],
    ["Array.prototype", "const own: any = []; own.map = 1;"],
    ["Function.prototype", "const own: any = () => 1; own.call = 1;"],
  ])("know that a frozen %s refuses a write through an object", (name, part) => {
    const freeze = `Object.freeze(${name});`;
    expect(isProved(createCopy("", part))).toBe(true);
    expect(isProved(createCopy("", `${freeze} ${part}`))).toBe(false);
    expect(isProved(createCopy(`try { ${REFUSED} ${freeze} } catch {}`, part))).toBe(false);
    expect(isProved(createCopy(freeze, "const own: any = {}; own.count = 1;"))).toBe(true);
  });
});

describe("contracts whose code uses a diagnostics channel after a statement that the prover skips", () => {
  const createRun = (body: string, setup = "") => `
import { channel } from "node:diagnostics_channel";
${setup}
export const put = (size: number): any => {
  let count = 1; const own: any = channel("own"); const add = () => { count = 2; };
  ${body}
  return count;
};
TLA.contract(put, ({ exit }: any) => exit.value === 1);
`;

  it.each([
    ["publishes", `try { ${REFUSED} } catch {} own.publish(1);`],
    ["asks for subscribers", `try { ${REFUSED} } catch {} if (own.hasSubscribers) count = 2;`],
    [
      "subscribes in a loop",
      `for (const _one of [1, 2]) { try { own.subscribe(add); own.publish(1); own.unsubscribe(add); count = 1; ${REFUSED} } catch {} }`,
    ],
  ])("follow code that %s", (_name, body) => {
    expect(isProved(createRun(body))).toBe(true);
  });

  const createSkipped = (part: string) =>
    `try { [1].values().map(() => { size.toString(3); ${part} }).toArray(); } catch {}`;

  it.each([
    ["subscribe", `${createSkipped("own.subscribe(add);")} own.publish(1);`],
    ["subscribe by its name", `${createSkipped('channel("own").subscribe(add);')} own.publish(1);`],
    ["publish", `own.subscribe(add); ${createSkipped("own.publish(1);")}`],
    [
      "publish by another name",
      `const same = own; own.subscribe(add); ${createSkipped("same.publish(1);")}`,
    ],
    [
      "publish as it converts a value",
      `own.subscribe(add); const run: any = { valueOf: () => { own.publish(1); return 1; } }; ${createSkipped("return 1 + run;")}`,
    ],
  ])("know that skipped code may %s", (_name, body) => {
    expect(isProved(createRun(body))).toBe(false);
  });

  it("know that skipped code may run a subscriber of the module", () => {
    const setup = `const held = channel("held"); const box = { count: 1 };
held.subscribe(() => { box.count = 2; });
const fire = () => { held.publish(1); };`;
    const read = "count = box.count;";
    expect(isProved(createRun(`box.count = 1; ${createSkipped("")} ${read}`, setup))).toBe(true);
    expect(isProved(createRun(`box.count = 1; ${createSkipped("fire();")} ${read}`, setup))).toBe(
      false,
    );
  });
});

describe("module values that grow with each call", () => {
  const createGrowing = (kept: string, part: string, result = "size") => `const kept = ${kept};
export const put = (size: number): any => {
  try { [1].values().take(1).toArray(); ${part} } catch {}
  return ${result};
};
TLA.contract(put, ({ args, exit }: any) => exit.ok && exit.value === args[0]);
`;

  it.each([
    ["a list of texts", "[] as string[]", 'kept.push("a");'],
    ["a list of objects", "[] as object[]", "kept.push({ size });"],
    ["a map", "new Map<number, number>()", "kept.set(size, 1);"],
  ])("stay out of a claim that reads no state: %s", (_name, kept, part) => {
    expect(isProved(createGrowing(kept, part))).toBe(true);
    const wrong = part.includes("set") ? "size + kept.size" : "size + kept.length";
    expect(isProved(createGrowing(kept, part, wrong))).toBe(false);
  });

  it.each([
    "Array.prototype.push.call(kept, () => {});",
    "Array.prototype.unshift.call(kept, () => {});",
    "kept.push.call(kept, () => {});",
    "Array.prototype.push.apply(kept, [() => {}]);",
    "Reflect.apply(Array.prototype.push, kept, [() => {}]);",
    "const same = kept; same.push(() => {});",
  ])("stay out of a claim while another function reads them: %s", (part) => {
    const createRead = (result: string) =>
      `${createGrowing("[] as any[]", part, result)}
export const send = (): void => { for (const one of kept) one(); };
`;
    expect(isProved(createRead("size"))).toBe(true);
    expect(isProved(createRead("size + kept.length"))).toBe(false);
  });

  it.each([
    'list["pop"]();',
    "Array.prototype.pop.call(list);",
    "Reflect.apply(list.splice, list, [0, 1]);",
    "const same = list; same.pop();",
    "(list as any)[name]();",
    "list.reverse().pop();",
    "list.sort().splice(0, 1);",
    "const same = list.fill(1); same.pop();",
    "list.forEach((_one, _at, all) => { all.length = 0; });",
    "list.forEach((...all) => { all[2].length = 0; });",
    "list.forEach(function () { arguments[2].length = 0; });",
    "list.forEach(clear);",
    "list.reduce((sum, _one, _at, all) => { all.length = 0; return sum; }, 0);",
    "clear(1, 1, list);",
  ])("keep the bound of a list that %s makes shorter", (cut) => {
    const createBound = (most: number) => `
const list: number[] = [];
const name: string = ["pop"][0];
const clear = (_one: number, _at: number, all: number[]) => { all.length = 0; };
export const put = (): void => { list.push(1); if (list.length > 12) { ${cut} } };
export const size = (): number => list.length;
TLA.contract(size, ({ exit }) => exit.ok && exit.value <= ${most});
`;
    expect(isProved(createBound(12))).toBe(true);
    expect(isProved(createBound(11))).toBe(false);
  });

  it.each([
    ["if (kept.length > 12) return; kept.push(1);", ""],
    ["for (const one of [1, 2]) { if (kept.length > 12) break; kept.push(one); }", ""],
    ["stop(); kept.push(1);", "const stop = () => { if (kept.length > 12) throw 1; };"],
    ["if (kept.length <= 12) kept.push(1);", ""],
    ["if (kept.length <= 12) Array.prototype.push.call(kept, 1);", ""],
    ["Array.prototype.push.apply(kept, kept.length > 12 ? [] : [1]);", ""],
    [
      "Reflect.apply(Array.prototype.push, kept, rest());",
      "const rest = (): number[] => (kept.length > 12 ? [] : [1]);",
    ],
    ["const same = kept; if (same.length <= 12) same.push(1);", ""],
    ["const isFull = kept.length > 12; if (!isFull) kept.push(1);", ""],
    [
      "for (const one of [...rest()]) kept.push(one);",
      "const rest = (): number[] => (kept.length > 12 ? [] : [1]);",
    ],
    ["kept.push(...(kept.length > 12 ? [] : [1]));", ""],
    ["kept.push(...[1].slice(kept.length > 12 ? 1 : 0));", ""],
    ["kept.push(...[1].filter(() => kept.length <= 12));", ""],
    ["kept.push(...((kept.length <= 12 && [1]) || []));", ""],
    ["kept.push(...rest());", "const rest = (): number[] => (kept.length > 12 ? [] : [1]);"],
    ["Array.prototype.push.call(kept, ...(kept.length > 12 ? [] : [1]));", ""],
    ["const same = kept; same.push(...(same.length > 12 ? [] : [1]));", ""],
    ["kept.push(); if (kept.length <= 12) kept.push(1);", ""],
    ["kept.push.call(kept); if (kept.length <= 12) kept.push(1);", ""],
    ["kept.push.apply(kept, []); if (kept.length <= 12) kept.push(1);", ""],
    ["new Array(12 - kept.length); kept.push(1);", ""],
    ["kept.push(new Array(12 - kept.length).length);", ""],
    ["kept.push((kept.length > 12 ? (null as any) : { id: 1 }).id);", ""],
    ["new Array(12 - count); count += 1; kept.push(1);", "let count = 0;"],
    [
      "check(); kept.push(1);",
      "const check = () => (kept.length > 12 ? (null as any) : { id: 1 }).id;",
    ],
    ["kept.push(...none); if (kept.length <= 12) kept.push(1);", "const none: number[] = [];"],
    [
      "if (isOff) kept.push(1); if (kept.length <= 12) kept.push(1);",
      "const isOff: boolean = [false][0];",
    ],
    [
      "for (const one of [1]) { if (isOn) break; kept.push(one); } if (kept.length <= 12) kept.push(1);",
      "const isOn: boolean = [true][0];",
    ],
    ["check(); kept.push(1); function check() { new Array(12 - kept.length); }", ""],
    [
      "let same = kept; same = [] as number[]; same.push(1); if (kept.length <= 12) kept.push(1);",
      "",
    ],
    [
      "({ push(_one: number) {} }).push.call(kept as any, 1); if (kept.length <= 12) kept.push(1);",
      "",
    ],
    ['try { JSON.parse("{"); kept.push(1); } catch {} if (kept.length <= 12) kept.push(1);', ""],
    [
      "try { [1].forEach(() => { throw 1; }); kept.push(1); } catch {} if (kept.length <= 12) kept.push(1);",
      "",
    ],
    ["new Array(12 - box.used); box.used += 1; kept.push(1);", "const box = { used: 0 };"],
    ["same.push(...(kept.length < 13 ? [1] : []));", "const same = kept;"],
    [
      "JSON.parse(all.get(0)!.length < 13 ? '1' : '{'); kept.push(1);",
      "const all = new Map([[0, kept]]);",
    ],
  ])("keep the bound of a list that stops growing: %s", (add, setup) => {
    const createStopping = (most: number) => `
const kept: number[] = [];
${setup}
export const put = (): void => { ${add} };
export const size = (): number => kept.length;
TLA.contract(size, ({ exit }) => exit.ok && exit.value <= ${most});
`;
    expect(isProved(createStopping(13))).toBe(true);
    expect(isProved(createStopping(12))).toBe(false);
  });

  it("end the proof when they double with each call", () => {
    const source = `const kept = ["a".repeat(100)];
export const put = (size: number): number => { kept.push(kept.join()); return size; };
TLA.contract(put, ({ args, exit }: any) => exit.value === args[0]);
`;
    expect(() => listDefinitions(source)).toThrow("whose values keep growing");
  });

  it("may take a large value in one step", () => {
    const source = `let kept: string[] = [];
export const put = (size: number): number => { kept = new Array(9_000).fill("a".repeat(60)); return size; };
TLA.contract(put, ({ args, exit }: any) => exit.value === args[0]);
`;
    expect(isProved(source)).toBe(true);
  });

  it("aren't empty for a function that reads them", () => {
    const read = "TLA.contract(read, ({ exit }: any) => exit.value === 0);";
    const source = `const kept: string[] = [];
export const put = (size: number) => { try { [1].values().take(1).toArray(); kept.push("a"); } catch {} };
export const read = () => kept.length;
`;
    expect(isProved(source + read)).toBe(false);
  });

  it("run the functions that they hold", () => {
    const source = `const kept: (() => void)[] = []; let count = 0;
export const put = (size: number) => {
  for (const run of kept) run();
  try { [1].values().take(1).toArray(); kept.push(() => { count = 1; }); } catch {}
  return count;
};
TLA.contract(put, ({ exit }: any) => exit.value === 0);
`;
    expect(isProved(source)).toBe(false);
  });
});
