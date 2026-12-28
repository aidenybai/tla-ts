import { useState } from "react";
import { cn } from "cn";
import { ContentBlocks } from "@/components/content";
import { DotPlot } from "@/components/dot-plot";
import { Section } from "@/components/section";
import { Table } from "@/components/ui/table";
import { ToggleGroup } from "@/components/ui/toggle-group";
import {
  formatRatio,
  getAmount,
  getCheckerTable,
  getSection,
  getWorkerLabel,
  TLA_TS,
  type CheckerRow,
  type CheckerTable,
  type WorkerCount,
} from "@/lib/checkers";
import type { ContentSection } from "@/lib/site-data";

const TIMES_TITLE = "Time to check each model";
const SPEEDUP_TITLE = "Speedup from 4 workers";
const MEMORY_TITLE = "Peak memory";

const DEFAULT_RIVAL = "TLC";
const TIMEOUT_SECONDS = 90;

const WORKER_COUNTS: WorkerCount[] = ["1", "4"];

const LOWEST_SECONDS = 0.01;
const HIGHEST_SECONDS = 100;
const getTimeShare = (seconds: number) =>
  Math.log10(seconds / LOWEST_SECONDS) / Math.log10(HIGHEST_SECONDS / LOWEST_SECONDS);
const TIME_TICKS = [0.01, 0.1, 1, 10, 100].map((seconds) => ({
  label: `${seconds} s`,
  share: getTimeShare(seconds),
}));

const PERFECT_SPEEDUP = 4;
const SPEEDUP_TICKS = [0, 1, 2, 3, 4].map((speedup) => ({
  label: `${speedup}×`,
  share: speedup / PERFECT_SPEEDUP,
}));

interface WorkersToggleProps {
  workers: WorkerCount;
  onChange: (workers: WorkerCount) => void;
}

const WorkersToggle = (props: WorkersToggleProps) => (
  <ToggleGroup.Root
    label="Workers"
    variant="pill"
    value={props.workers}
    onValueChange={(value) => props.onChange(value === "1" ? "1" : "4")}
  >
    {WORKER_COUNTS.map((workers) => (
      <ToggleGroup.Item key={workers} value={workers}>
        {getWorkerLabel(workers)}
      </ToggleGroup.Item>
    ))}
  </ToggleGroup.Root>
);

interface RivalToggleProps {
  checkers: string[];
  rival: string;
  onChange: (rival: string) => void;
}

const RivalToggle = (props: RivalToggleProps) => (
  <ToggleGroup.Root
    label="Compare TLA-ts with"
    variant="pill"
    value={props.rival}
    onValueChange={props.onChange}
  >
    {props.checkers
      .filter((checker) => checker !== TLA_TS)
      .map((checker) => (
        <ToggleGroup.Item key={checker} value={checker}>
          {checker}
        </ToggleGroup.Item>
      ))}
  </ToggleGroup.Root>
);

const getLowest = (row: CheckerRow) =>
  Math.min(...Array.from(row.cells.values(), (cell) => cell.amount ?? Infinity));

interface CheckerTableProps {
  table: CheckerTable;
}

const CheckerAmounts = (props: CheckerTableProps) => (
  <Table.Root>
    <Table.Head>
      <Table.HeadCell className="px-3">Model</Table.HeadCell>
      {props.table.checkers.map((checker) => (
        <Table.HeadCell key={checker} className="px-2 text-right">
          {checker}
        </Table.HeadCell>
      ))}
    </Table.Head>
    <Table.Body>
      {props.table.rows.map((row) => {
        const lowest = getLowest(row);
        return (
          <Table.Row key={row.model}>
            <Table.Cell className="px-3">{row.model}</Table.Cell>
            {Array.from(row.cells, (entry) => (
              <Table.Cell
                key={entry[0]}
                label={entry[0]}
                className={cn(
                  "px-2 max-sm:px-3 sm:text-right",
                  entry[1].amount === lowest ? "font-semibold" : "text-muted-foreground",
                )}
              >
                {entry[1].text}
              </Table.Cell>
            ))}
          </Table.Row>
        );
      })}
    </Table.Body>
  </Table.Root>
);

const getTimeResult = (own: number | undefined, other: number | undefined, rival: string) => {
  if (own === undefined) return `${TLA_TS} timed out`;
  if (other === undefined) return `${rival} timed out`;
  return own < other ? `${formatRatio(other / own)} faster` : `${formatRatio(own / other)} slower`;
};

interface SectionProps {
  section: ContentSection;
}

const TimesFigure = (props: SectionProps) => {
  const [workers, setWorkers] = useState<WorkerCount>("1");
  const [rival, setRival] = useState(DEFAULT_RIVAL);
  const table = getCheckerTable(props.section, workers);
  const winCount = table.rows.filter(
    (row) => (getAmount(row, TLA_TS) ?? Infinity) < (getAmount(row, rival) ?? Infinity),
  ).length;
  return (
    <figure className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RivalToggle checkers={table.checkers} rival={rival} onChange={setRival} />
        <WorkersToggle workers={workers} onChange={setWorkers} />
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <span role="status" className="text-foreground">
          TLA-ts is faster than {rival} on {winCount} of {table.rows.length} models
        </span>
        <DotPlot.Legend rival={rival} />
      </figcaption>
      <DotPlot.Root ticks={TIME_TICKS}>
        <DotPlot.Rows>
          {table.rows.map((row) => {
            const own = getAmount(row, TLA_TS);
            const other = getAmount(row, rival);
            return (
              <DotPlot.Row
                key={row.model}
                name={row.model}
                detail={`${row.states} states`}
                result={getTimeResult(own, other, rival)}
                note={`${row.cells.get(TLA_TS)?.text} s vs ${other === undefined ? `>${TIMEOUT_SECONDS}` : row.cells.get(rival)?.text} s`}
                tlaTsShare={own === undefined ? undefined : getTimeShare(own)}
                rivalShare={other === undefined ? undefined : getTimeShare(other)}
              />
            );
          })}
        </DotPlot.Rows>
        <DotPlot.Axis />
      </DotPlot.Root>
      <p className="text-sm text-faint">
        Further left is faster. Each gridline is 10× the one before it.
      </p>
      <CheckerAmounts table={table} />
      <p className="text-sm text-faint">
        Seconds with {getWorkerLabel(workers)}. The fastest is bold.
      </p>
    </figure>
  );
};

interface SpeedupFigureProps {
  times: ContentSection;
}

const SpeedupFigure = (props: SpeedupFigureProps) => {
  const [rival, setRival] = useState(DEFAULT_RIVAL);
  const alone = getCheckerTable(props.times, "1");
  const together = getCheckerTable(props.times, "4");
  const getSpeedup = (index: number, checker: string) => {
    const before = getAmount(alone.rows[index], checker);
    const after = getAmount(together.rows[index], checker);
    return before === undefined || after === undefined ? undefined : before / after;
  };
  return (
    <figure className="flex flex-col gap-4">
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <RivalToggle checkers={alone.checkers} rival={rival} onChange={setRival} />
        <DotPlot.Legend rival={rival} />
      </figcaption>
      <DotPlot.Root ticks={SPEEDUP_TICKS}>
        <DotPlot.Rows>
          {alone.rows.map((row, index) => {
            const own = getSpeedup(index, TLA_TS);
            const other = getSpeedup(index, rival);
            return (
              <DotPlot.Row
                key={row.model}
                name={row.model}
                detail={`${row.states} states`}
                result={own === undefined ? `${TLA_TS} timed out` : formatRatio(own)}
                note={
                  other === undefined
                    ? `${rival} timed out`
                    : `vs ${formatRatio(other)} for ${rival}`
                }
                tlaTsShare={own === undefined ? undefined : own / PERFECT_SPEEDUP}
                rivalShare={other === undefined ? undefined : other / PERFECT_SPEEDUP}
              />
            );
          })}
        </DotPlot.Rows>
        <DotPlot.Axis />
      </DotPlot.Root>
      <p className="text-sm text-faint">Further right gains more from the extra workers.</p>
    </figure>
  );
};

const MemoryFigure = (props: SectionProps) => {
  const [workers, setWorkers] = useState<WorkerCount>("1");
  return (
    <figure className="flex flex-col gap-4">
      <WorkersToggle workers={workers} onChange={setWorkers} />
      <CheckerAmounts table={getCheckerTable(props.section, workers)} />
      <figcaption className="text-sm text-faint">
        MB with {getWorkerLabel(workers)}. The lowest is bold.
      </figcaption>
    </figure>
  );
};

const getIntroduction = (section: ContentSection) =>
  section.blocks.slice(
    0,
    section.blocks.findIndex((block) => block.kind === "heading"),
  );

interface BenchmarksProps {
  sections: ContentSection[];
}

export const Benchmarks = (props: BenchmarksProps) => {
  const times = getSection(props.sections, TIMES_TITLE);
  const speedup = getSection(props.sections, SPEEDUP_TITLE);
  const memory = getSection(props.sections, MEMORY_TITLE);
  return props.sections.map((section) => (
    <Section.Root key={section.title}>
      <Section.Title>{section.title}</Section.Title>
      <ContentBlocks
        blocks={section === times || section === memory ? getIntroduction(section) : section.blocks}
      />
      {section === times && <TimesFigure section={times} />}
      {section === speedup && <SpeedupFigure times={times} />}
      {section === memory && <MemoryFigure section={memory} />}
    </Section.Root>
  ));
};
