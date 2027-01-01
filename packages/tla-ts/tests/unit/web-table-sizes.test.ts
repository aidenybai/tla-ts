import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

interface Column {
  least?: number;
  most?: number;
  percent?: number;
  pad?: number;
  isFixed?: boolean;
}

interface Row {
  height: number;
  percent?: number;
  isHeld?: boolean;
  isBegun?: boolean;
}

const getBoolean = (isTrue = false) => (isTrue ? "TRUE" : "FALSE");

const getColumns = (columns: readonly Column[]) =>
  `<<${columns
    .map(
      (column) =>
        `[min |-> ${column.least ?? 0}, max |-> ${column.most ?? 0}, percent |-> ${(column.percent ?? 0) * 100}, pad |-> ${column.pad ?? 0}, isFixed |-> ${getBoolean(column.isFixed)}]`,
    )
    .join(", ")}>>`;

const getRows = (rows: readonly Row[]) =>
  `<<${rows
    .map(
      (row) =>
        `[h |-> ${row.height}, percent |-> ${(row.percent ?? 0) * 100}, isHeld |-> ${getBoolean(row.isHeld)}, isBegun |-> ${getBoolean(row.isBegun)}, isBody |-> TRUE]`,
    )
    .join(", ")}>>`;

const getHeights = (rows: string) =>
  `LET rows == ${rows} IN [i \\in DOMAIN rows |-> rows[i].h] \\o <<>>`;

const PIXEL = 64;

const CASES: readonly (readonly [string, string])[] = [
  [
    `LET wide == TableFixedWidths(${getColumns([50, 30, 20].map((percent) => ({ percent, pad: 12 * PIXEL })))}, ${136 * PIXEL})
IN [i \\in DOMAIN wide |-> (wide[i] + 32) \\div 64] \\o <<>>`,
    "<<63, 42, 31>>",
  ],
  [
    `TableFixedWidths(${getColumns([{ most: 100, isFixed: true }, {}, {}])}, 300)`,
    "<<100, 100, 100>>",
  ],
  [
    `TableFixedWidths(${getColumns([
      { most: 100, isFixed: true },
      { most: 50, isFixed: true },
    ])}, 300)`,
    "<<200, 100>>",
  ],
  [`TableFixedWidths(${getColumns([{ isFixed: true }, {}])}, 90)`, "<<0, 90>>"],
  [
    `TableWidths(${getColumns([
      { least: 20, most: 40 },
      { least: 50, most: 100, isFixed: true },
    ])}, 200, {1, 2}, TRUE)`,
    "<<100, 100>>",
  ],
  [
    `TableWidths(${getColumns([{ least: 20, most: 100, isFixed: true }])}, 200, {1}, FALSE)`,
    "<<100>>",
  ],
  [
    getHeights(
      `TableRowsGrown(${getRows([{ height: 10, isHeld: true }, { height: 10 }, { height: 30 }])}, 1, 3, 90, Absent, 0, FALSE)`,
    ),
    "<<10, 20, 60>>",
  ],
  [
    getHeights(
      `TableRowsGrown(${getRows([{ height: 10, percent: 50, isHeld: true }, { height: 10 }])}, 1, 2, 100, 100, 0, FALSE)`,
    ),
    "<<50, 50>>",
  ],
  [
    getHeights(
      `TableRowsGrown(${getRows([{ height: 10 }, { height: 10, isBegun: true }])}, 1, 2, 60, Absent, 0, TRUE)`,
    ),
    "<<10, 50>>",
  ],
  [
    getHeights(
      `TableRowsGrown(${getRows([{ height: 0 }, { height: 0 }])}, 1, 2, 60, Absent, 0, TRUE)`,
    ),
    "<<0, 60>>",
  ],
  [
    `TableSectionsGrown(${getRows([{ height: 10, percent: 50 }, { height: 10 }])}, 100)`,
    "<<50, 50>>",
  ],
];

it("shares a table's width and height among its columns and rows", async () => {
  const printed = await print(
    CASES.map((one) => one[0]),
    { isNative: false },
  );
  expect(printed).toEqual(CASES.map((one) => one[1]));
});
