import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

// https://www.unicode.org/Public/17.0.0/ucd/BidiCharacterTest.txt
const CASES = [
  "2680 0028 05D0 0029 2681 005B 0061;0;0;0 0 1 0 0 0 0;0 1 2 3 4 5 6",
  "2680 0028 0061 05D0 0028 0029 2681 0028 0029;0;0;0 0 0 1 0 0 0 0 0;0 1 2 3 4 5 6 7 8",
  "0028 0061 0028 0062 005B 05D0 0029 005D 2680;0;0;0 0 0 0 0 1 0 0 0;0 1 2 3 4 5 6 7 8",
  "0028 0061 05D0 0029 0028 0062 05D1 0029;0;0;0 0 1 0 0 0 1 0;0 1 2 3 4 5 6 7",
  "0028 05D0 2680 0028 2681 005B 005D 2682 0029;1;1;1 1 1 1 1 1 1 1 1;8 7 6 5 4 3 2 1 0",
  "0061 0020 3008 0062 002E 0031 232A;1;1;2 2 2 2 2 2 2;0 1 2 3 4 5 6",
  "05D0 0020 3008 05D1 002E 0031 3009;0;0;1 1 1 1 1 2 1;6 5 4 3 2 1 0",
  "202B 0061 0028 0062 202C 202E 0029;2;0;x 2 2 2 x x 1;6 1 2 3",
  "202E 202D 05D0 202C 0028 202C 202B 0061 0029 0062;2;1;x x 4 x 3 x x 4 4 4;7 8 9 4 2",
  "202E 0028 202C 202B 0061 0029 0062;2;0;x 1 x x 2 2 2;4 5 6 1",
  "0061 202D 202C 0020 0031 0020 0032 002D 0033;1;1;2 x x 2 2 2 2 2 2;0 3 4 5 6 7 8",
  "0061 0028 0062 2067 05D0 0066 2069 05D4 0029 05D5;0;0;0 0 0 0 1 2 0 1 0 1;0 1 2 3 5 4 6 7 8 9",
  "0061 0028 0062 005B 0063 2068 05D0 2069 0064 005D 0065 0029 0066;0;0;0 0 0 0 0 0 1 0 0 0 0 0 0;0 1 2 3 4 5 6 7 8 9 10 11 12",
  "0061 0028 0062 2067 05D0 0066 2069 05D4 0029 05D5;1;1;2 1 2 1 3 4 1 1 1 1;9 8 7 6 5 4 3 2 1 0",
  "0061 0028 0062 005B 0063 2068 05D0 2069 0064 005D 0065 0029 0066;1;1;2 2 2 2 2 2 3 2 2 2 2 2 2;0 1 2 3 4 5 6 7 8 9 10 11 12",
  "05D0 2067 202A 0041;1;1;1 1 x 4;3 1 0",
  "0061 0028 0062 202B 202C 0029 0020 05D0;1;1;2 2 2 x x 2 1 1;7 6 0 1 2 5",
  "0627 202B 002A 202C 0020 0031 002D 0032;0;0;1 x 1 x 1 2 2 2;5 6 7 4 2 0",
  "202D 202E 0061 202C 0028 005B 202C 202A 05D0 005D 0029 05D1;2;0;x x 3 x 2 2 x x 3 3 3 3;2 4 5 11 10 9 8",
  "202A 0661 0028 05D0 0029;2;1;x 4 3 3 3;4 3 2 1",
  "062A 0031 002F 0032;2;1;1 2 2 2;1 2 3 0",
  "0028 005B 005D 05D0 2680 05D1 0029 05D2;1;1;1 1 1 1 1 1 1 1;7 6 5 4 3 2 1 0",
  "0028 005D 05D0 2680 0029 05D1;0;0;0 0 1 0 0 1;0 1 2 3 4 5",
  "0028 005B 2680 005D 0061 05D0 0029 2681;1;1;1 1 1 1 2 1 1 1;7 6 5 4 3 2 1 0",
  "0028 2680 05D0 0061 0028 0029 0029 2681;0;0;0 0 1 0 0 0 0 0;0 1 2 3 4 5 6 7",
  "0028 0029 05D0 0061 005B 0062 005D 2680;0;0;0 0 1 0 0 0 0 0;0 1 2 3 4 5 6 7",
  "0028 0061 0028 005B 0062 0029 05D0 005D;0;0;0 0 0 0 0 0 1 0;0 1 2 3 4 5 6 7",
].map((line) => line.split(";"));

const getSequence = (values: readonly (string | number)[]) => `<<${values.join(", ")}>>`;

it("finds the levels of Unicode's own cases", async () => {
  const printed = await print(
    CASES.map((row) => {
      const points = getSequence(row[0].split(" ").map((point) => Number.parseInt(point, 16)));
      const wanted = getSequence(row[3].split(" ").map((level) => (level === "x" ? -1 : level)));
      return `LET points == ${points}
  wanted == ${wanted}
  cells == [i \\in DOMAIN points |-> BidiCell(points[i])] \\o <<>>
  first == BidiFirst(cells, 1, 0, FALSE)
  base == ${row[1] === "2" ? "IF first = Absent THEN 0 ELSE first" : row[1]}
  levels == BidiLevels(cells, base)
IN base = ${row[2]} /\\ \\A i \\in DOMAIN wanted : wanted[i] \\in {-1, levels[i]}`;
    }),
    { isNative: true },
  );
  expect(CASES.filter((_row, index) => printed[index] !== "TRUE")).toEqual([]);
});

it("orders the characters of Unicode's own cases", async () => {
  const printed = await print(
    CASES.map((row) => {
      const levels = row[3].split(" ");
      const places = levels.flatMap((level, index) => (level === "x" ? [] : [index]));
      const order = row[4].split(" ").map((index) => places.indexOf(Number(index)) + 1);
      return `BidiOrder(${getSequence(places.map((place) => levels[place]))}) = ${getSequence(order)}`;
    }),
    { isNative: true },
  );
  expect(CASES.filter((_row, index) => printed[index] !== "TRUE")).toEqual([]);
});
