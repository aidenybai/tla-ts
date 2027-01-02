import { useContext } from "react";
import { ContentBlocks } from "@/components/content";
import { Leaderboard } from "@/components/leaderboard";
import { Matrix } from "@/components/matrix";
import { Section } from "@/components/section";
import { NumberText } from "@/components/ui/number-text";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { setQueryParameter, useQuery } from "@/hooks/use-query";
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
import { renderContext } from "@/lib/render-context";
import {
  getRestoreScript,
  getSelection,
  HIDE_RESULTS_SCRIPT,
  type PrerenderedView,
  type Selection,
} from "@/lib/restore-results";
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
            peakMemory={`${Math.round(standing.peakMemory).toLocaleString("en-US")}\u00a0MB`}
            isHighlighted={standing.checker === TLA_TS}
          />
        ))}
      </Leaderboard.Body>
    </Leaderboard.Root>
  );
};

interface BreakdownProps {
  section: ContentSection;
  selection: Selection;
}

const Breakdown = (props: BreakdownProps) => {
  const workers = props.selection.workers;
  const measure = props.selection.measure;
  const times = getCheckerTable(props.section, "time", workers);
  const sortModel = times.rows.find((row) => row.model === props.selection.model)?.model;
  const matrix = getMatrix(getCheckerTable(props.section, measure, workers), measure, sortModel);
  return (
    <figure className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <figcaption role="status" className="text-sm text-faint">
          {UNIT_NAMES[measure]} with {getWorkerLabel(workers)}, and times the{" "}
          {measure === "time" ? "fastest" : "lowest"}
        </figcaption>
        <ToggleGroup.Root
          label="Measure"
          variant="pill"
          value={measure}
          onValueChange={(value) =>
            setQueryParameter("measure", value === "memory" ? value : undefined)
          }
        >
          <ToggleGroup.Item value="time">Time</ToggleGroup.Item>
          <ToggleGroup.Item value="memory">Peak RAM</ToggleGroup.Item>
        </ToggleGroup.Root>
      </div>
      <Matrix.Root caption={`${UNIT_NAMES[measure]} with ${getWorkerLabel(workers)}`}>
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
              detail={`${times.rows[index].states} states`}
              isSorted={sortModel === row.model}
              onSort={() =>
                setQueryParameter("model", sortModel === row.model ? undefined : row.model)
              }
            >
              {row.cells.map((cell) => (
                <Matrix.Cell
                  key={cell.checker}
                  checker={cell.checker}
                  isHighlighted={cell.checker === TLA_TS}
                  isTimeout={cell.text === undefined}
                  timesLowest={cell.timesLowest}
                >
                  <Matrix.Amount>
                    {cell.text === undefined ? "Timeout" : `${cell.text}\u00a0${UNITS[measure]}`}
                  </Matrix.Amount>
                  {cell.ratio !== undefined && <Matrix.Ratio>{cell.ratio}</Matrix.Ratio>}
                </Matrix.Cell>
              ))}
            </Matrix.Row>
          ))}
          <Matrix.Row
            name="Geom. mean"
            detail={`${matrix.meanModelCount} models`}
            isSorted={sortModel === undefined}
            onSort={() => setQueryParameter("model", undefined)}
          >
            {matrix.mean.map((cell) => (
              <Matrix.Cell
                key={cell.checker}
                checker={cell.checker}
                isHighlighted={cell.checker === TLA_TS}
                timesLowest={cell.timesLowest}
              >
                <Matrix.Amount>{cell.text}</Matrix.Amount>
              </Matrix.Cell>
            ))}
          </Matrix.Row>
        </Matrix.Body>
      </Matrix.Root>
      <p className="text-sm text-pretty text-faint">
        Sorted by <span>{sortModel ?? "geometric mean"}</span>. Select a model to sort this table by
        it.
        {measure === "memory" &&
          matrix.timeoutModels.length > 0 &&
          ` The mean leaves out ${listFormat.format(matrix.timeoutModels)}, where a checker timed out.`}
      </p>
    </figure>
  );
};

interface ResultsProps {
  summary: string;
  section: ContentSection;
}

interface ResultsViewProps extends ResultsProps {
  selection: Selection;
}

const ResultsView = (props: ResultsViewProps) => {
  const workers = props.selection.workers;
  return (
    <div className="flex flex-col gap-4 [&>section]:mt-6">
      <div className="flex flex-col gap-4">
        <ToggleGroup.Root
          label="Workers"
          variant="pill"
          value={workers}
          onValueChange={(value) => setQueryParameter("workers", value === "4" ? value : undefined)}
        >
          <ToggleGroup.Item value="1">
            <NumberText>{getWorkerLabel("1")}</NumberText>
          </ToggleGroup.Item>
          <ToggleGroup.Item value="4">
            <NumberText>{getWorkerLabel("4")}</NumberText>
          </ToggleGroup.Item>
        </ToggleGroup.Root>
        <Ranking section={props.section} workers={workers} />
        <div
          dir="ltr"
          className="rtl:text-right text-xs text-faint max-sm:tracking-tight sm:text-sm"
        >
          <ContentBlocks blocks={[{ kind: "paragraph", text: props.summary }]} />
        </div>
      </div>
      <Section.Root>
        <Section.Title>Every model</Section.Title>
        <Breakdown section={props.section} selection={props.selection} />
      </Section.Root>
    </div>
  );
};

const SELECTIONS: Selection[] = [
  { workers: "1", measure: "time", model: null },
  { workers: "1", measure: "memory", model: null },
  { workers: "4", measure: "time", model: null },
  { workers: "4", measure: "memory", model: null },
];

const RestoreScript = (props: ResultsProps) => {
  const render = useContext(renderContext);
  const getView = (selection: Selection, index: number): PrerenderedView => {
    const table = getCheckerTable(props.section, selection.measure, selection.workers);
    const checkers = getMatrix(table, selection.measure, undefined).checkers;
    return {
      workers: selection.workers,
      measure: selection.measure,
      html:
        index === 0
          ? undefined
          : render?.(
              <ResultsView summary={props.summary} section={props.section} selection={selection} />,
            ),
      orders: table.rows.map((row) => ({
        model: row.model,
        columns: getMatrix(table, selection.measure, row.model).checkers.map((checker) =>
          checkers.indexOf(checker),
        ),
      })),
    };
  };
  return (
    <script
      suppressHydrationWarning
      dangerouslySetInnerHTML={{
        __html: render === undefined ? "" : getRestoreScript(SELECTIONS.map(getView)),
      }}
    />
  );
};

const Results = (props: ResultsProps) => {
  const selection = getSelection(useQuery());
  const isHydrated = useIsHydrated();
  return (
    <div>
      {!isHydrated && <script dangerouslySetInnerHTML={{ __html: HIDE_RESULTS_SCRIPT }} />}
      <ResultsView summary={props.summary} section={props.section} selection={selection} />
      {!isHydrated && <RestoreScript summary={props.summary} section={props.section} />}
    </div>
  );
};

interface BenchmarksProps {
  summary: string;
  sections: ContentSection[];
}

export const Benchmarks = (props: BenchmarksProps) => {
  const results = getSection(props.sections, RESULTS_TITLE);
  return props.sections.map((section) =>
    section === results ? (
      <Results key={section.title} summary={props.summary} section={section} />
    ) : (
      <Section.Root key={section.title}>
        <Section.Title>{section.title}</Section.Title>
        <ContentBlocks blocks={section.blocks} />
      </Section.Root>
    ),
  );
};
