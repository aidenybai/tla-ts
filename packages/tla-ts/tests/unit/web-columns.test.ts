import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getStrip = (leads: string, tall: number, short = "Absent", longs = "<<>>", shut = "Absent") =>
  `[from |-> 0, leads |-> ${leads}, tall |-> ${tall}, isWhole |-> FALSE, short |-> ${short}, longs |-> ${longs}, shut |-> ${shut}]`;

const TWO_TALL = getStrip("<<[n |-> 2, tall |-> 100]>>", 50);

const LONG = getStrip("<<>>", 100, "Absent", "<<[i |-> 1, by |-> 30]>>");

const SHUT = getStrip("<<>>", 100, "Absent", "<<>>", "1");

const CASES: readonly (readonly [string, string])[] = [
  [`StripAt(${TWO_TALL}, 150)`, "[from |-> 100, i |-> 1, to |-> 200, next |-> 200]"],
  [`StripAt(${TWO_TALL}, 250)`, "[from |-> 250, i |-> 3, to |-> 300, next |-> 300]"],
  [`StripOf(${TWO_TALL}, 3)`, "[from |-> 250, to |-> 300, next |-> 300]"],
  [`StripEnd(${TWO_TALL}, 80, 20)`, "Absent"],
  [`StripEnd(${TWO_TALL}, 80, 30)`, "100"],
  [`StripEnd(${TWO_TALL}, 100, 130)`, "Absent"],
  [
    `StripEnd(${getStrip("<<[n |-> 1, tall |-> 100], [n |-> 2, tall |-> 40]>>", 100)}, 80, 90)`,
    "180",
  ],
  [`StripEnd(${getStrip("<<>>", 100, "[i |-> 0, room |-> 49, lack |-> 10]")}, 20, 30)`, "100"],
  [`StripEnd(${getStrip("<<>>", 100, "[i |-> 0, room |-> 49, lack |-> 10]")}, 120, 30)`, "Absent"],
  [`StripTaller(${getStrip("<<[n |-> 1, tall |-> 50]>>", 100)}, 10)`, "50"],
  [`StripAt(${LONG}, 210)`, "[from |-> 100, i |-> 1, to |-> 200, next |-> 230]"],
  [`StripAt(${LONG}, 230)`, "[from |-> 230, i |-> 2, to |-> 330, next |-> 330]"],
  [`StripEnd(${LONG}, 150, 60)`, "230"],
  [`StripLack(${LONG}, 150, 260)`, "60"],
  [`StripLonger(${LONG}, <<StripNote("long", 110, "plain", 30)>>)`, "Absent"],
  [`StripLonger(${LONG}, <<StripNote("long", 110, "plain", 40)>>)`, "<<[i |-> 1, by |-> 40]>>"],
  [`StripRooms(${getStrip("<<>>", 6400)}, 0, 0, 1280, 12800, TRUE)`, "<<5120, 5120>>"],
  [`StripRooms(${getStrip("<<>>", 6400)}, 0, 0, 1280, 6400, FALSE)`, "<<5120, 1280>>"],
  [`StripAt(${SHUT}, 50)`, "[from |-> 0, i |-> 0, to |-> 100, next |-> 100]"],
  [
    `StripAt(${SHUT}, 750) = [from |-> 100, i |-> 1, to |-> LayoutLimit, next |-> LayoutLimit]`,
    "TRUE",
  ],
  [`ColumnsShare(<<[h |-> 300, n |-> 1], [h |-> 100, n |-> 1]>>, 4)`, "100"],
  [`ColumnsShare(<<[h |-> 300, n |-> 1]>>, 2)`, "150"],
  [`ColumnsShare(<<[h |-> 300, n |-> 1], [h |-> 100, n |-> 1]>>, 1)`, "300"],
];

it("finds the columns that content goes to", async () => {
  const printed = await print(
    CASES.map((one) => one[0]),
    { isNative: false },
  );
  expect(printed).toEqual(CASES.map((one) => one[1]));
});

it("reads the code points of surrogate pairs and of lone surrogates", async () => {
  expect(
    await print(["StringToCodePoints(<<97, 55357, 56832, 55357, 98, 56832>>)"], {
      isNative: false,
    }),
  ).toEqual(["<<97, 128512, 55357, 98, 56832>>"]);
});

it("clips each piece of a cut box to its column", async () => {
  const cut = `ColumnsCut(<<[k |-> "box", node |-> 1, x |-> 0, y |-> 50, w |-> 40, h |-> 100, border |-> <<4, 4, 4, 4>>, clip |-> <<<<1, 4, 54, 36, 146>>>>]>>, ${getStrip("<<>>", 100)}, 0, FALSE, LAMBDA i : <<i * 1000, 0>>)`;
  expect(
    await print([`${cut}[1].clip`, `${cut}[2].clip`, `<<${cut}[1].piece, ${cut}[2].piece>>`], {
      isNative: false,
    }),
  ).toEqual([
    "<<<<1, 4, 54, 36, 100>>>>",
    "<<<<1, 1004, 0, 1036, 46>>>>",
    "<<<<0, 100>>, <<50, 100>>>>",
  ]);
});
