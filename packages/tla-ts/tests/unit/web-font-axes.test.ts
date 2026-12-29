import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const UNDERLINE_METRICS = Buffer.from(
  "00010000000000080002001c756e646f00010000756e6473000000000001000000100002000000440000005000020004c000c0000000000000000000000040004000000000000000000000000000c000c0000000000000000000000040004000000100000002000200039d64000100020002000000010087ff6a",
  "hex",
);
const STORE_START = 28;

const getFont = (tag: string, table: Uint8Array, spot: readonly string[]) =>
  `[bytes |-> ${getSequence(table)}, tables |-> (N("${tag}") :> [at |-> 0]), spot |-> <<${spot.join(", ")}>>]`;

const LOW = "NumFromInt(0 - 1)";
const MIDDLE = "PosZero";
const HALF = "NumDiv(OneNum, NumFromInt(2))";
const HIGH = "OneNum";

const getUnderline = (spot: readonly string[]) => {
  const font = getFont("MVAR", UNDERLINE_METRICS, spot);
  return `<<FontShifted(${font}, N("undo")) - 150, FontShifted(${font}, N("unds")) + 100>>`;
};

it("moves a variable font's underline to where the static fonts have it", async () => {
  expect(
    await print(
      [
        getUnderline([LOW, MIDDLE]),
        getUnderline([HIGH, MIDDLE]),
        getUnderline([MIDDLE, LOW]),
        getUnderline([MIDDLE, HIGH]),
        getUnderline([HALF, MIDDLE]),
        getUnderline([MIDDLE, MIDDLE]),
      ],
      false,
    ),
  ).toEqual([
    "<<-15, 100>>",
    "<<-300, 100>>",
    "<<-150, 1>>",
    "<<-150, 200>>",
    "<<-225, 100>>",
    "<<-150, 100>>",
  ]);
});

it("keeps a metric that a font doesn't vary", async () => {
  const font = getFont("MVAR", UNDERLINE_METRICS, [LOW, LOW]);
  expect(await print([`FontShifted(${font}, N("xhgt"))`], false)).toEqual(["0"]);
});

it("widens a glyph by its entry, and one past the last entry by the last", async () => {
  const map = [0, 0, 0, 3, 2, 0, 2];
  const store = UNDERLINE_METRICS.subarray(STORE_START);
  const table = Uint8Array.from([
    0,
    1,
    0,
    0,
    0,
    0,
    0,
    27,
    0,
    0,
    0,
    20,
    ...Array(8).fill(0),
    ...map,
    ...store,
  ]);
  const font = getFont("HVAR", table, [LOW, HIGH]);
  expect(
    await print(
      [0, 1, 2, 9].map((glyph) => `FontWidened(${font}, ${glyph})`),
      false,
    ),
  ).toEqual(["135", "100", "135", "135"]);
});

it("maps a place on an axis along the font's own segments", async () => {
  const pairs = [-1, -1, 0, 0, 0.5, 0.25, 1, 1].map((value) => (value * 16_384) & 0xffff);
  const words = [1, 0, 0, 2, 0, 4, ...pairs];
  const table = Uint8Array.from(words.flatMap((word) => [word >> 8, word & 0xff]));
  const font = getFont("avar", table, []);
  const getPlace = (place: string) =>
    `LET warped == FontWarped(${font}, <<${place}, ${place}>>)
     IN [i \\in 1..2 |-> NumToInt(NumMul(warped[i], NumFromInt(1000)))]`;
  expect(
    await print([LOW, HALF, `NumDiv(NumFromInt(3), NumFromInt(4))`, HIGH].map(getPlace), false),
  ).toEqual(["<<-1000, -1000>>", "<<500, 250>>", "<<750, 625>>", "<<1000, 1000>>"]);
});
