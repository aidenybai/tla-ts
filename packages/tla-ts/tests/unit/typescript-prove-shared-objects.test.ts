import { describe, expect, it } from "vite-plus/test";
import { check, compile } from "../../src";
import { compileProofSpec } from "../../src/typescript/proof";

const PAIR = `let first = { size: 0 };
let second = { size: 0 };
`;

const GROW = `export const grow = () => {
  first.size = 2;
};
export const isSmall = () => second.size < 2;
`;

const LISTS = `let list = [{ size: 0 }];
let copy = [{ size: 0 }];
`;

const GROW_COPY = `export const grow = () => {
  if (copy.length > 0) copy[0].size = 2;
};
export const isSmall = () => list.every((item) => item.size < 2);
`;

const SHARED: [string, string, string][] = [
  [
    "a local in two variables",
    `${PAIR}export const share = () => {
  const made = { size: 1 };
  first = made;
  second = made;
};
${GROW}`,
    "made",
  ],
  [
    "one variable in another",
    `${PAIR}export const share = () => {
  first = { size: 1 };
  second = first;
};
${GROW}`,
    "first",
  ],
  [
    "a second name of a local",
    `${PAIR}export const share = () => {
  const made = { size: 1 };
  const other = made;
  first = made;
  second = other;
};
${GROW}`,
    "made",
  ],
  [
    "a local that only one branch shares",
    `${PAIR}export const share = (isShared: boolean) => {
  const made = { size: 1 };
  const other = { size: 1 };
  first = made;
  second = isShared ? made : other;
};
${GROW}`,
    "made",
  ],
  [
    "an argument that a function stores twice",
    `${PAIR}const put = (made: { size: number }) => {
  first = made;
  second = made;
};
export const share = () => {
  put({ size: 1 });
};
${GROW}`,
    "made",
  ],
  [
    "a constant that a reset stores",
    `const DEFAULTS = { size: 0 };
let first = { size: 0 };
let isReset = false;
export const reset = () => {
  first = DEFAULTS;
  isReset = true;
};
export const grow = () => {
  first.size = 2;
  isReset = false;
};
export const isSmall = () => !isReset || first.size < 2;
`,
    "DEFAULTS",
  ],
  [
    "a constant that two variables start from",
    `const start = { size: 0 };
let first = start;
let second = start;
${GROW}`,
    "start",
  ],
  [
    "one object in two fields",
    `let state = { first: { size: 0 }, second: { size: 0 } };
export const share = () => {
  const made = { size: 1 };
  state = { first: made, second: made };
};
export const grow = () => {
  state.first.size = 2;
};
export const isSmall = () => state.second.size < 2;
`,
    "{ first: made, second: made }",
  ],
  [
    "an array in two variables",
    `let first = [0];
let second = [0];
export const share = () => {
  const made = [1];
  first = made;
  second = made;
};
export const grow = () => {
  if (first.length < 3) first.push(2);
};
export const isSmall = () => second.length < 2;
`,
    "made",
  ],
  [
    "the elements of a slice",
    `${LISTS}export const share = () => {
  copy = list.slice();
};
${GROW_COPY}`,
    "list.slice()",
  ],
  [
    "the elements of a spread",
    `${LISTS}export const share = () => {
  copy = [...list];
};
${GROW_COPY}`,
    "[...list]",
  ],
  [
    "a local that the step reads after a write to the state",
    `${PAIR}export const share = () => {
  const made = { size: 1 };
  first = made;
  first.size = 2;
  second = { size: made.size };
};
export const isSmall = () => second.size < 2;
`,
    "made",
  ],
];

const SEPARATE: [string, string][] = [
  [
    "one object in two variables that no step writes into",
    `${PAIR}export const share = () => {
  const made = { size: 1 };
  first = made;
  second = made;
};
export const isSmall = () => second.size < 2;
`,
  ],
  [
    "a local that the state takes once",
    `${PAIR}export const make = (size: 0 | 1) => {
  const made = { size };
  first = made;
};
${GROW}`,
  ],
  [
    "the objects that a function makes",
    `${PAIR}const make = (size: number) => ({ size });
export const reset = () => {
  first = make(0);
  second = make(1);
};
${GROW}`,
  ],
  [
    "the elements that a new list keeps from the one it replaces",
    `let first = [{ size: 0 }];
export const add = () => {
  if (first.length < 2) first.push({ size: 0 });
};
export const reset = () => {
  first = first.map((item) => (item.size === 1 ? { size: 0 } : item));
};
export const isSmall = () => first.every((item) => item.size < 2);
`,
  ],
  [
    "the fields that a new object keeps from the one it replaces",
    `let state = { items: [0], count: 0 };
export const add = () => {
  if (state.items.length < 2) state.items.push(1);
};
export const count = () => {
  state = { ...state, count: 1 };
};
export const isSmall = () => state.count < 2;
`,
  ],
];

describe("the proof of a program that writes into the objects of its state", () => {
  it.each(SHARED)("refuses to store %s", async (_name, source, stored) => {
    expect(() => compileProofSpec({ source })).toThrow(
      `tla-ts can't prove a program that may store ${stored} while something else holds the same object, where a write into one changes both: store a copy`,
    );
    const result = await check(await compile({ source }));
    expect(result.violation?.name).toBe("isSmall");
  });

  it.each(SEPARATE)("translates %s", (_name, source) => {
    expect(compileProofSpec({ source }).source).toContain("isSmall");
  });
});
