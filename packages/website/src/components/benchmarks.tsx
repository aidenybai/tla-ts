import { useState } from "react";
import { ContentBlocks } from "@/components/content";
import { Leaderboard } from "@/components/leaderboard";
import { Matrix } from "@/components/matrix";
import { Section } from "@/components/section";
import { ToggleGroup } from "@/components/ui/toggle-group";
import {
  formatRatio,
  getCheckerTable,
  getMatrix,
  getSection,
  getStandings,
  getWorkerLabel,
  TLA_TS,
  type Measure,
  type WorkerCount,
} from "@/lib/checkers";
import type { ContentSection } from "@/lib/site-data";

const RESULTS_TITLE = "Results";

const UNITS = { time: "s", memory: "MB" } satisfies Record<Measure, string>;
const UNIT_NAMES = { time: "Seconds", memory: "Peak MB" } satisfies Record<Measure, string>;

const listFormat = new Intl.ListFormat("en-US");

interface FigureProps {
  section: ContentSection;
  workers: WorkerCount;
}

const Ranking = (props: FigureProps) => {
  const times = getCheckerTable(props.section, "time", props.workers);
  const standings = getStandings(times, getCheckerTable(props.section, "memory", props.workers));
  const slowest = Math.max(...standings.map((standing) => standing.mean));
  return (
    <Leaderboard.Root caption={`Checkers ranked by time with ${getWorkerLabel(props.workers)}`}>
      <Leaderboard.Head />
      <Leaderboard.Body>
        {standings.map((standing, index) => (
          <Leaderboard.Row
            key={standing.checker}
            rank={index + 1}
            checker={standing.checker}
            share={standing.mean / slowest}
            mean={formatRatio(standing.mean)}
            finished={`${standing.finishedCount}/${times.rows.length}`}
            peakMemory={`${Math.round(standing.peakMemory).toLocaleString("en-US")} MB`}
            isHighlighted={standing.checker === TLA_TS}
          />
        ))}
      </Leaderboard.Body>
    </Leaderboard.Root>
  );
};

const Breakdown = (props: FigureProps) => {
  const [measure, setMeasure] = useState<Measure>("time");
  const [sortModel, setSortModel] = useState<string>();
  const times = getCheckerTable(props.section, "time", props.workers);
  const matrix = getMatrix(
    getCheckerTable(props.section, measure, props.workers),
    measure,
    sortModel,
  );
  return (
    <figure className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <figcaption role="status" className="text-sm text-faint">
          {UNIT_NAMES[measure]} with {getWorkerLabel(props.workers)}, and times the{" "}
          {measure === "time" ? "fastest" : "lowest"}
        </figcaption>
        <ToggleGroup.Root
          label="Measure"
          variant="pill"
          value={measure}
          onValueChange={(value) => setMeasure(value === "time" ? "time" : "memory")}
        >
          <ToggleGroup.Item value="time">Time</ToggleGroup.Item>
          <ToggleGroup.Item value="memory">Peak RAM</ToggleGroup.Item>
        </ToggleGroup.Root>
      </div>
      <Matrix.Root caption={`${UNIT_NAMES[measure]} with ${getWorkerLabel(props.workers)}`}>
        <Matrix.Head>
          {matrix.checkers.map((checker) => (
            <Matrix.HeadCell key={checker} isHighlighted={checker === TLA_TS}>
              {checker}
            </Matrix.HeadCell>
          ))}
        </Matrix.Head>
        <Matrix.Body>
          {matrix.rows.map((row, index) => (
            <Matrix.Row
              key={row.model}
              name={row.model}
              detail={times.rows[index].states}
              isSorted={sortModel === row.model}
              onSort={() => setSortModel(sortModel === row.model ? undefined : row.model)}
            >
              {row.cells.map((cell) => (
                <Matrix.Cell
                  key={cell.checker}
                  isHighlighted={cell.checker === TLA_TS}
                  isTimeout={cell.text === undefined}
                  timesLowest={cell.timesLowest}
                >
                  {cell.text === undefined ? (
                    "Timeout"
                  ) : (
                    <Matrix.Amount unit={UNITS[measure]}>{cell.text}</Matrix.Amount>
                  )}
                  {cell.ratio !== undefined && <Matrix.Ratio>{cell.ratio}</Matrix.Ratio>}
                </Matrix.Cell>
              ))}
            </Matrix.Row>
          ))}
          <Matrix.Row
            name="Geom. mean"
            detail={`${matrix.meanModelCount} models`}
            isSorted={sortModel === undefined}
            onSort={() => setSortModel(undefined)}
          >
            {matrix.mean.map((cell) => (
              <Matrix.Cell
                key={cell.checker}
                isHighlighted={cell.checker === TLA_TS}
                timesLowest={cell.timesLowest}
              >
                {cell.text}
              </Matrix.Cell>
            ))}
          </Matrix.Row>
        </Matrix.Body>
      </Matrix.Root>
      <p className="text-sm text-pretty text-faint">
        The number under each model is its distinct states. Select a model to sort the checkers by
        it.
        {measure === "memory" &&
          ` The mean leaves out ${listFormat.format(matrix.timeoutModels)}, where a checker timed out.`}
      </p>
    </figure>
  );
};

interface ResultsProps {
  section: ContentSection;
}

const Results = (props: ResultsProps) => {
  const [workers, setWorkers] = useState<WorkerCount>("1");
  const introduction = props.section.blocks.slice(
    0,
    props.section.blocks.findIndex((block) => block.kind === "heading"),
  );
  return (
    <>
      <div className="mt-4 flex flex-col gap-4">
        <ToggleGroup.Root
          label="Workers"
          variant="pill"
          value={workers}
          onValueChange={(value) => setWorkers(value === "1" ? "1" : "4")}
        >
          <ToggleGroup.Item value="1">{getWorkerLabel("1")}</ToggleGroup.Item>
          <ToggleGroup.Item value="4">{getWorkerLabel("4")}</ToggleGroup.Item>
        </ToggleGroup.Root>
        <Ranking section={props.section} workers={workers} />
        <div className="text-xs text-faint max-sm:tracking-tight sm:text-sm">
          <ContentBlocks blocks={introduction.slice(0, 1)} />
        </div>
      </div>
      <Section.Root>
        <Section.Title>Every model</Section.Title>
        <Breakdown section={props.section} workers={workers} />
        <div className="text-sm text-muted-foreground">
          <ContentBlocks blocks={introduction.slice(1)} />
        </div>
      </Section.Root>
    </>
  );
};

interface BenchmarksProps {
  sections: ContentSection[];
}

export const Benchmarks = (props: BenchmarksProps) => {
  const results = getSection(props.sections, RESULTS_TITLE);
  return props.sections.map((section) =>
    section === results ? (
      <Results key={section.title} section={section} />
    ) : (
      <Section.Root key={section.title}>
        <Section.Title>{section.title}</Section.Title>
        <ContentBlocks blocks={section.blocks} />
      </Section.Root>
    ),
  );
};
