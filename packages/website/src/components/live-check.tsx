import { lazy, Suspense, useMemo, useState } from "react";
import { useRun } from "@/hooks/use-run";
import { jsTlaWorkerContext } from "@/lib/js-tla-worker";
import type { LineNote } from "@/lib/run-worker";
import type { Source } from "@/lib/site-data";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { Code } from "./code";
import { Verdict } from "./verdict";

const LiveCheckChart = lazy(() =>
  import("./live-check-chart").then((loaded) => ({ default: loaded.LiveCheckChart })),
);

const NO_NOTES: LineNote[] = [];
const VIOLATED = /^Invariant (\w+) is violated$/;

type View = "typescript" | "statechart";

interface LiveCheckProps {
  source: Source;
  fileName: string;
  /** The program the check runs, when it bundles code the view leaves out. */
  program?: string;
}

export const LiveCheck = (props: LiveCheckProps) => {
  const worker = jsTlaWorkerContext.useParts();
  const runner = useRun();
  const [view, setView] = useState<View>("typescript");
  const result = runner.isRunning ? undefined : runner.result;
  const search = result?.search;
  const failing = search?.checkedStates.find((state) => state.isFailing);
  const run = () =>
    runner.run({
      typescript: { source: props.program ?? props.source.code, fileName: props.fileName },
    });
  const sourceNotes = useMemo((): LineNote[] => {
    if (result?.status !== "failed" || failing === undefined) return NO_NOTES;
    const violatedLine = props.source.code
      .split("\n")
      .findIndex((line) => line.startsWith(`export const ${VIOLATED.exec(result.title)?.[1]} `));
    return [
      { line: 1, text: failing.text, tone: "neutral" },
      ...(violatedLine === -1
        ? []
        : [{ line: violatedLine + 1, text: "violated", tone: "danger" } satisfies LineNote]),
    ];
  }, [result, failing, props.source]);
  return (
    <div
      onPointerDown={worker.start}
      onFocus={worker.start}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && !runner.isRunning) run();
      }}
      className="w-full"
    >
      <Code.Root source={props.source} notes={sourceNotes}>
        <Code.Header>
          <output className="flex min-w-0 flex-1 items-center gap-1.5 max-sm:contents max-sm:text-xs">
            <ToggleGroup.Root
              label="View"
              variant="pill"
              value={view}
              onValueChange={(value) => {
                setView(value === "statechart" ? value : "typescript");
                if (value === "statechart" && runner.result === undefined && !runner.isRunning)
                  run();
              }}
              className="mr-1 -ml-1.5 max-sm:justify-self-start"
            >
              <ToggleGroup.Item value="typescript">TypeScript</ToggleGroup.Item>
              <ToggleGroup.Item value="statechart">Statechart</ToggleGroup.Item>
            </ToggleGroup.Root>
            {result && (
              <span className="min-w-0 max-sm:col-span-2 max-sm:row-start-2 max-sm:pl-1">
                <Verdict result={result} />
              </span>
            )}
          </output>
          <Code.Run isRunning={runner.isRunning} isDone={result !== undefined} onRun={run} />
        </Code.Header>
        {view !== "statechart" && <Code.Content />}
        <div
          hidden={view !== "statechart"}
          className="relative -mx-4 -mt-2 -mb-4 h-72 w-[calc(100%+2rem)]"
        >
          {search === undefined ? (
            <div role="status" className="absolute inset-0 grid place-items-center">
              {runner.isRunning ? (
                <>
                  <span className="sr-only">Checking…</span>
                  <Spinner className="size-5 text-muted-foreground transition-opacity delay-150 duration-150 ease-out starting:opacity-0" />
                </>
              ) : (
                result && <span className="text-sm text-faint">No statechart for this result.</span>
              )}
            </div>
          ) : (
            view === "statechart" && (
              <Suspense>
                <LiveCheckChart search={search} isBugFramed={failing !== undefined} />
              </Suspense>
            )
          )}
        </div>
      </Code.Root>
    </div>
  );
};
