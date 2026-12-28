import { MissingTableError } from "./errors";
import type { ContentSection } from "./site-data";

export const TLA_TS = "TLA-ts";

export type WorkerCount = "1" | "4";

interface CheckerCell {
  text: string;
  /** Undefined when the checker timed out. */
  amount: number | undefined;
}

export interface CheckerRow {
  model: string;
  states: string;
  cells: Map<string, CheckerCell>;
}

export interface CheckerTable {
  checkers: string[];
  rows: CheckerRow[];
}

const TIMEOUT = "Timeout";
const STATES = "Distinct states";

export const getWorkerLabel = (workers: WorkerCount) =>
  workers === "1" ? "1 worker" : `${workers} workers`;

export const getSection = (sections: ContentSection[], title: string) => {
  const section = sections.find((innerSection) => innerSection.title === title);
  if (section === undefined)
    throw new MissingTableError(`The benchmarks need a "${title}" section`);
  return section;
};

export const getCheckerTable = (section: ContentSection, workers: WorkerCount): CheckerTable => {
  const label = getWorkerLabel(workers);
  const headingIndex = section.blocks.findIndex(
    (block) => block.kind === "heading" && block.text === label,
  );
  const table = section.blocks[headingIndex + 1];
  if (headingIndex === -1 || table?.kind !== "table")
    throw new MissingTableError(`${section.title} needs a table under "${label}"`);
  const firstChecker = table.header.indexOf(TLA_TS);
  const statesIndex = table.header.indexOf(STATES);
  return {
    checkers: table.header.slice(firstChecker),
    rows: table.rows.map((row) => ({
      model: row[0],
      states: row[statesIndex] ?? "",
      cells: new Map(
        row.slice(firstChecker).map((text, index) => [
          table.header[firstChecker + index],
          {
            text,
            amount: text === TIMEOUT ? undefined : Number(text.replaceAll(",", "")),
          },
        ]),
      ),
    })),
  };
};

export const getAmount = (row: CheckerRow, checker: string) => row.cells.get(checker)?.amount;

export const formatRatio = (ratio: number) => `${ratio.toFixed(ratio < 10 ? 2 : 1)}×`;
