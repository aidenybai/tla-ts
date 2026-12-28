import { MissingTableError } from "./errors";
import type { ContentSection } from "./site-data";

export const TLA_TS = "TLA-ts";
export const TLC = "TLC";
export const TIMEOUT_SECONDS = 90;

export type Measure = "time" | "memory";
export type WorkerCount = "1" | "4";

interface CheckerCell {
  text: string;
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
const TABLE_TITLES = {
  time: "Time",
  memory: "Peak memory",
} satisfies Record<Measure, string>;

export const getWorkerLabel = (workers: WorkerCount) =>
  workers === "1" ? "1 worker" : `${workers} workers`;

export const getSection = (sections: ContentSection[], title: string) => {
  const section = sections.find((innerSection) => innerSection.title === title);
  if (section === undefined)
    throw new MissingTableError(`The benchmarks need a "${title}" section`);
  return section;
};

export const getCheckerTable = (
  section: ContentSection,
  measure: Measure,
  workers: WorkerCount,
): CheckerTable => {
  const title = `${TABLE_TITLES[measure]} with ${getWorkerLabel(workers)}`;
  const headingIndex = section.blocks.findIndex(
    (block) => block.kind === "heading" && block.text === title,
  );
  const table = section.blocks[headingIndex + 1];
  if (headingIndex === -1 || table?.kind !== "table")
    throw new MissingTableError(`${section.title} needs a table under "${title}"`);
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

export const formatRatio = (ratio: number) => {
  if (ratio >= 100) return `${ratio.toFixed(0)}×`;
  if (ratio >= 10) return `${ratio.toFixed(1)}×`;
  return `${ratio.toFixed(ratio < 0.1 ? 3 : 2)}×`;
};

export interface MatrixCell {
  checker: string;
  text: string | undefined;
  ratio: string | undefined;
  timesLowest: number | undefined;
}

interface MatrixRow {
  model: string;
  cells: MatrixCell[];
}

export interface Matrix {
  checkers: string[];
  mean: MatrixCell[];
  meanModelCount: number;
  rows: MatrixRow[];
  timeoutModels: string[];
}

export interface Standing {
  checker: string;
  mean: number;
  finishedCount: number;
  peakMemory: number;
}

const getAmount = (row: CheckerRow, checker: string, measure: Measure) =>
  row.cells.get(checker)?.amount ?? (measure === "time" ? TIMEOUT_SECONDS : undefined);

const getLowest = (row: CheckerRow) =>
  Math.min(...Array.from(row.cells.values(), (cell) => cell.amount ?? Infinity));

const getGeometricMeans = (table: CheckerTable, measure: Measure) => {
  const sums = new Map(table.checkers.map((checker) => [checker, 0]));
  const amounts = table.rows
    .map((row) =>
      table.checkers.flatMap((checker) => {
        const amount = getAmount(row, checker, measure);
        return amount === undefined ? [] : [{ checker, timesLowest: amount / getLowest(row) }];
      }),
    )
    .filter((row) => row.length === table.checkers.length);
  for (const row of amounts)
    for (const entry of row)
      sums.set(entry.checker, (sums.get(entry.checker) ?? 0) + Math.log(entry.timesLowest));
  return new Map(Array.from(sums, (entry) => [entry[0], Math.exp(entry[1] / amounts.length)]));
};

export const getStandings = (times: CheckerTable, memory: CheckerTable): Standing[] =>
  Array.from(getGeometricMeans(times, "time"), (entry) => ({
    checker: entry[0],
    mean: entry[1],
    finishedCount: times.rows.filter((row) => row.cells.get(entry[0])?.amount !== undefined).length,
    peakMemory: Math.max(...memory.rows.map((row) => row.cells.get(entry[0])?.amount ?? 0)),
  })).toSorted((first, second) => first.mean - second.mean);

export const getMatrix = (
  table: CheckerTable,
  measure: Measure,
  sortModel: string | undefined,
): Matrix => {
  const means = getGeometricMeans(table, measure);
  const sortRow = table.rows.find((row) => row.model === sortModel);
  const getRank = (checker: string) =>
    (sortRow === undefined ? means.get(checker) : getAmount(sortRow, checker, measure)) ??
    Number.MAX_VALUE;
  const checkers = table.checkers.toSorted((first, second) => getRank(first) - getRank(second));
  const timeoutModels = table.rows
    .filter((row) => Array.from(row.cells.values()).some((cell) => cell.amount === undefined))
    .map((row) => row.model);
  return {
    checkers,
    timeoutModels,
    meanModelCount: table.rows.length - (measure === "memory" ? timeoutModels.length : 0),
    mean: checkers.map((checker) => {
      const mean = means.get(checker);
      return {
        checker,
        text: mean === undefined ? undefined : formatRatio(mean),
        ratio: undefined,
        timesLowest: mean,
      };
    }),
    rows: table.rows.map((row) => ({
      model: row.model,
      cells: checkers.map((checker) => {
        const cell = row.cells.get(checker);
        const amount = getAmount(row, checker, measure);
        const timesLowest = amount === undefined ? undefined : amount / getLowest(row);
        const isTimeout = cell?.amount === undefined;
        return {
          checker,
          text: isTimeout ? undefined : cell.text,
          ratio:
            timesLowest === undefined
              ? undefined
              : `${isTimeout ? "> " : ""}${formatRatio(timesLowest)}`,
          timesLowest,
        };
      }),
    })),
  };
};
