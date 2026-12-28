import type { OutputRow } from "./output-rows";
import type { Token } from "./site-data";

const NO_STYLE = {};

export const readOutline = (outline: string | undefined, source: string) => {
  const tokens: Record<number, Token[]> = {};
  const getLine = (number: number, cells: string[]): OutputRow => {
    tokens[number] = cells.map((content) => ({ content, style: NO_STYLE }));
    return { kind: "line", number };
  };
  const rows =
    outline === undefined
      ? source.split("\n").map((content, index) => getLine(index + 1, [content]))
      : outline.split("\n").map((row): OutputRow => {
          const [head, ...cells] = row.split("\t");
          if (head === "") return { kind: "comment", text: cells.join("") };
          if (head === "+")
            return { kind: "fold", name: "", lineCount: Number(cells[0]), isOpen: false };
          return getLine(Number(head), cells);
        });
  return { rows, tokens };
};
