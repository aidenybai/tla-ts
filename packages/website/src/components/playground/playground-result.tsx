import { Fragment, useState } from "react";
import { usePlaygroundView } from "@/lib/playground-view";
import { getStateNames, type SearchState } from "@/lib/search";
import { useSearchPath } from "@/hooks/use-search-path";
import { useIsResultOpen, usePlayground } from "./playground-context";
import { Result } from "./result";
import { StateGraph } from "@/components/state-graph";
import { Verdict } from "@/components/verdict";

export const PlaygroundResult = () => {
  const playground = usePlayground();
  const isResultOpen = useIsResultOpen();
  const setIsResultShown = usePlaygroundView((view) => view.setIsResultShown);
  const hoverState = usePlaygroundView((view) => view.hoverState);
  const result = playground.result;
  const search = result?.search;
  const path = useSearchPath(
    search,
    usePlaygroundView((view) => view.hoveredStateId),
  );
  const [selectedId, setSelectedId] = useState<string>();
  const shownState = path.at(0) ?? search?.checkedStates.find((state) => state.id === selectedId);
  const reveal = (state: SearchState) => {
    setSelectedId(state.id);
    if (!playground.isWide && state.id !== selectedId) return;
    const workspace = playground.workspaceRef.current;
    const name = getStateNames(state).at(0);
    const mark = playground.sourceMarks.find((found) => found.name === name);
    const sourcePane = workspace?.querySelector('[data-pane="source"]');
    const editor = sourcePane?.querySelector("textarea");
    if (mark && sourcePane && editor) {
      const lines = playground.source.split("\n").length;
      const line = playground.source.slice(0, mark.start).split("\n").length - 1;
      sourcePane.scrollTo({
        top: (line + 0.5) * (editor.clientHeight / lines) - sourcePane.clientHeight / 2,
      });
    }
    workspace
      ?.querySelector(`[data-pane="output"] [data-line="${state.line}"]`)
      ?.scrollIntoView({ block: "center", inline: "nearest" });
    if (!playground.isWide) setIsResultShown(false);
  };
  return (
    <Result.Root isOpen={isResultOpen}>
      <Result.Header
        onClose={() => {
          setIsResultShown(false);
          playground.runButtonRef.current?.focus({ preventScroll: true });
        }}
      />
      <Result.Body>
        {playground.isRunning ? (
          <Result.Skeleton
            status={
              playground.progress === undefined
                ? "Loading the checker…"
                : playground.progress.kind === "compiling"
                  ? "Compiling…"
                  : playground.progress.states === undefined
                    ? "Checking…"
                    : `Checking… ${playground.progress.states.toLocaleString("en-US")} states so far`
            }
          >
            <StateGraph.Skeleton />
          </Result.Skeleton>
        ) : (
          result && (
            <>
              <Result.Section title="Verdict">
                <Verdict result={result} />
                {result.detail !== undefined && (
                  <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground select-text">
                    {result.detail}
                  </p>
                )}
              </Result.Section>
              {result.heldLines !== undefined && result.heldLines.length > 0 && (
                <Result.Section title="Not checked">
                  {result.heldLines.map((line) => (
                    <p key={line} className="text-muted-foreground">
                      {line}
                    </p>
                  ))}
                </Result.Section>
              )}
              {result.graphNote !== undefined && (
                <Result.Section title="Statechart">
                  <p className="text-muted-foreground">{result.graphNote}</p>
                </Result.Section>
              )}
              {search && search.listedStates.length > 0 && (
                <Result.Section
                  title={result.status === "passed" ? "States" : "Steps to the failing state"}
                  count={search.listedStates.length}
                  className="min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)]"
                >
                  <StateGraph.Root
                    search={search}
                    className="-mx-2 px-2 pb-2"
                    path={path}
                    selectedId={selectedId}
                    onHover={hoverState}
                    onSelect={reveal}
                  />
                </Result.Section>
              )}
              {search && search.listedStates.length > 0 && (
                <Result.Section title="State" className="h-36 grid-rows-[auto_minmax(0,1fr)]">
                  {shownState ? (
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] content-start gap-x-3 gap-y-1 overflow-y-auto font-mono text-xs">
                      {shownState.variables.map((variable) => (
                        <Fragment key={variable.name}>
                          <dt className="text-muted-foreground">{variable.name}</dt>
                          <dd className="wrap-anywhere text-foreground select-text">
                            {variable.value}
                          </dd>
                        </Fragment>
                      ))}
                    </dl>
                  ) : (
                    <p className="text-muted-foreground">
                      {playground.isWide
                        ? "Point at a step, or focus it, to read its whole state."
                        : "Tap a step to read its whole state. Tap it again to see it in the code."}
                    </p>
                  )}
                </Result.Section>
              )}
            </>
          )
        )}
      </Result.Body>
    </Result.Root>
  );
};
