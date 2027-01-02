import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const PIXEL = 64;

const getRoom = (count: number, row: number, full: number) =>
  `BalanceRoom([lean |-> 100, count |-> ${count}, row |-> ${row}, mark |-> 30], ${full})`;

const CASES: readonly (readonly [string, string])[] = [
  [
    `BalanceHalved(0, ${200 * PIXEL}, LAMBDA cap : cap >= ${90 * PIXEL}) \\div 64 \\in 90..91`,
    "TRUE",
  ],
  [`BalanceHalved(0, ${200 * PIXEL}, LAMBDA cap : FALSE)`, String(200 * PIXEL)],
  [`BalanceHalved(${100 * PIXEL}, ${200 * PIXEL}, LAMBDA cap : TRUE) \\div 64 <= 101`, "TRUE"],
  [getRoom(0, 2, 500), "400"],
  [getRoom(1, 2, 500), "370"],
  [getRoom(0, 0, 60), "0"],
];

it("finds the narrowest lines and the room they have", async () => {
  const printed = await print(
    CASES.map((one) => one[0]),
    { isNative: false },
  );
  expect(printed).toEqual(CASES.map((one) => one[1]));
});
