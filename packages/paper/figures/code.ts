import { getCodeCard, getHandArrow, getSvg, getText, type Figure } from "#figures/style";

const EDITOR_HEIGHT = 328;
const LEDGER_HEIGHT = 368;

const getBracket = (posX: number, top: number, bottom: number) =>
  getHandArrow(`M${posX} ${top}q5 1 5 6V${bottom - 6}q0 5 -5 6`);

export const editor: Figure = {
  height: EDITOR_HEIGHT,
  html: [
    getCodeCard({
      left: 1,
      width: 326,
      height: EDITOR_HEIGHT - 4,
      name: "src/editor.ts",
      code: `import { getSaved, put } from "#server";
let draft = 0;
let isDirty = false;

export const edit = (value: 1 | 2) => {
  draft = value;
  isDirty = true;
};
export const save = async () => {
  await put(draft);
  isDirty = false;
};
export const isCleanSaved = () =>
  isDirty || getSaved() === draft;`,
    }),
    getCodeCard({
      left: 335,
      width: 284,
      height: 208,
      name: "server.ts",
      code: `import { request }
  from "tla-ts:io";
let saved = 0;

export const put = (value: number) =>
  request("put", () => {
    saved = value;
  });
export const getSaved = () =>
  saved;`,
    }),
    getCodeCard({
      left: 335,
      top: 216,
      width: 284,
      height: 108,
      name: "Terminal",
      code: `$ npx tla src
Error: Invariant
  editor.isCleanSaved
  is violated.`,
    }),
    getSvg(EDITOR_HEIGHT, [
      getBracket(168, 58, 86),
      getText(179, 78, "state", { style: "hand" }),
      getBracket(248, 124, 236),
      getText(259, 186, "actions", { style: "hand" }),
      getBracket(250, 268, 300),
      getText(258, 292, "invariant", { style: "hand" }),
      getText(512, 148, "waits here", { style: "hand" }),
    ]),
  ].join(""),
};

export const ledger: Figure = {
  height: LEDGER_HEIGHT,
  html: [
    getCodeCard({
      left: 1,
      width: 262,
      height: LEDGER_HEIGHT - 4,
      name: "ledger.ts",
      code: `export const transfer = (
  from: Account,
  to: Account,
  amount: number,
) => {
  if (from === to ||
      !withdraw(
        from, amount))
    return false;
  deposit(to, amount);
  transfers += 1;
  return true;
};`,
    }),
    getCodeCard({
      left: 271,
      width: 348,
      height: LEDGER_HEIGHT - 4,
      name: "ledger.tla.ts",
      code: `export const Withdraw =
  TLA.contract(
    ledger.withdraw,
    ([id, amount], pre,
     post, exit) =>
      amount > 0 &&
      pre.balances[id] >= amount
        ? exit.ok &&
          exit.value &&
          TLA.eq(post, {
            ...pre,
            balances: credit(
              pre, id, -amount),
            held:
              pre.held - amount })
        : exit.ok &&
          !exit.value &&
          TLA.eq(post, pre));`,
    }),
    getSvg(LEDGER_HEIGHT, [
      getText(188, 248, "by contract", { style: "hand" }),
      getText(500, 176, "withdrawn", { style: "hand" }),
      getText(548, 338, "unchanged", { style: "hand" }),
    ]),
  ].join(""),
};
