import { ContentBlocks } from "@/components/content";
import { Leaderboard } from "@/components/leaderboard";
import { Matrix } from "@/components/matrix";
import { Section } from "@/components/section";
import { NumberText } from "@/components/ui/number-text";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { useQuery } from "@/hooks/use-query";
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

const HIDE_UNTIL_RESTORED = `if(location.search)document.currentScript.parentElement.style.visibility="hidden"`;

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

const Breakdown = (props: FigureProps) => {
  const query = useQuery();
  const measure: Measure = query.parameters.get("measure") === "memory" ? "memory" : "time";
  const times = getCheckerTable(props.section, "time", props.workers);
  const sortModel = times.rows.find((row) => row.model === query.parameters.get("model"))?.model;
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
          onValueChange={(value) =>
            query.setParameter("measure", value === "memory" ? value : undefined)
          }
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
              detail={`${times.rows[index].states} states`}
              isSorted={sortModel === row.model}
              onSort={() =>
                query.setParameter("model", sortModel === row.model ? undefined : row.model)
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
            onSort={() => query.setParameter("model", undefined)}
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
        Sorted by {sortModel ?? "geometric mean"}. Select a model to sort this table by it. The
        ranking above always uses the geometric mean of the times.
        {measure === "memory" &&
          ` The mean here leaves out ${listFormat.format(matrix.timeoutModels)}, where a checker timed out.`}
      </p>
    </figure>
  );
};

interface ResultsProps {
  section: ContentSection;
}

const Results = (props: ResultsProps) => {
  const query = useQuery();
  const isHydrated = useIsHydrated();
  const workers: WorkerCount = query.parameters.get("workers") === "4" ? "4" : "1";
  const introduction = props.section.blocks.slice(
    0,
    props.section.blocks.findIndex((block) => block.kind === "heading"),
  );
  return (
    <div
      suppressHydrationWarning
      style={{ visibility: isHydrated ? "visible" : undefined }}
      className="flex flex-col gap-4 [&>section]:mt-6"
    >
      {!isHydrated && <script dangerouslySetInnerHTML={{ __html: HIDE_UNTIL_RESTORED }} />}
      <div className="mt-4 flex flex-col gap-4">
        <ToggleGroup.Root
          label="Workers"
          variant="pill"
          value={workers}
          onValueChange={(value) =>
            query.setParameter("workers", value === "4" ? value : undefined)
          }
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
    </div>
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
