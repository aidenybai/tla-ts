const MAX_NUMBER = 99;
const MAX_SLACK = 199;

const SYMBOLS = {
  thunk: ["() =>", "()=>"],
  define: ["=="],
  atMost: ["<="],
  atLeast: [">="],
  plusAssign: ["+="],
  minusAssign: ["-="],
  increment: ["++"],
  decrement: ["--"],
  arrow: ["->"],
  comment: ["//", "\\*"],
  and: ["/\\"],
  assign: ["="],
  less: ["<"],
  more: [">"],
  plus: ["+"],
  minus: ["-"],
  modulo: ["%"],
  open: ["("],
  close: [")"],
  begin: ["{"],
  end: ["}"],
  semicolon: [";"],
  prime: ["'"],
  query: ["?"],
  bar: ["|"],
};

const WORDS = {
  exportConst: ["export const"],
  let: ["let"],
  if: ["if"],
  invariant: ["inv"],
  init: ["Init"],
  next: ["Next"],
  inc: ["inc"],
  dec: ["dec"],
  count: ["count"],
  x: ["x"],
};

export interface Spelling {
  text: string;
  mark: number[];
}

export const createMarks = (firstMark: number) => {
  let nextMark = firstMark;
  const takeMarks = (count: number) => Array.from({ length: count }, () => nextMark++);
  const takeMark = () => takeMarks(1);
  const takeTokens = <Name extends string>(texts: Record<Name, readonly string[]>) => {
    const marks = new Map<string, number[]>();
    const spellings: Spelling[] = [];
    for (const name in texts) {
      const mark = takeMark();
      marks.set(name, mark);
      for (const text of texts[name]) spellings.push({ text, mark });
    }
    return { getMark: (name: Name) => marks.get(name) ?? [], spellings };
  };

  const symbols = takeTokens(SYMBOLS);
  const words = takeTokens(WORDS);
  const budgets = takeMarks(2 * MAX_NUMBER + 2);
  const slacks = takeMarks(MAX_SLACK);
  const changes = takeMarks(2 * MAX_NUMBER + 1);
  const flippedChanges = takeMarks(2 * MAX_NUMBER + 1);
  return {
    takeMark,
    getAllMarks: () =>
      Array.from({ length: nextMark - firstMark }, (_mark, index) => firstMark + index),
    symbols,
    words,
    variable: [...words.getMark("count"), ...words.getMark("x")],
    identifier: takeMark(),
    unknown: takeMark(),
    numbers: takeMarks(MAX_NUMBER + 1),
    maximums: takeMarks(MAX_NUMBER + 3),
    raises: takeMarks(MAX_NUMBER + 3),
    bounds: takeMarks(MAX_NUMBER + 2),
    budgets,
    slacks,
    changes,
    flippedChanges,
    getBudget: (slack: number) => budgets[MAX_NUMBER + 1 - slack],
    getSlack: (slack: number) => slacks[MAX_SLACK - slack],
    getChange: (change: number) => changes[MAX_NUMBER - change],
    lowerBounds: takeMarks(2),
    asked: takeMark(),
  };
};

export type Marks = ReturnType<typeof createMarks>;
