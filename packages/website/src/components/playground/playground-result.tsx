import { ListBullets, TreeStructure } from "@phosphor-icons/react";
import { usePlaygroundView } from "@/lib/playground-view";
import { getStateNames, type SearchState } from "@/lib/search";
import { useSearchPath } from "@/hooks/use-search-path";
import { usePlayground } from "./playground-context";
import { Result } from "./result";
import { StateGraph } from "@/components/state-graph";
import { Statechart } from "@/components/statechart";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { Verdict } from "@/components/verdict";

export const PlaygroundResult = () => {
  const playground = usePlayground();
  const isResultShown = usePlaygroundView((view) => view.isResultShown);
  const setIsResultShown = usePlaygroundView((view) => view.setIsResultShown);
  const hoverState = usePlaygroundView((view) => view.hoverState);
  const isChartShown = usePlaygroundView((view) => view.isChartShown);
  const setIsChartShown = usePlaygroundView((view) => view.setIsChartShown);
  const result = playground.result;
  const search = result?.search;
  const path = useSearchPath(
    search,
    usePlaygroundView((view) => view.hoveredStateId),
  );
  const reveal = (state: SearchState) => {
    const workspace = playground.workspaceRef.current;
    const name = getStateNames(state).at(0) ?? "";
    for (const target of [
      workspace?.querySelector(`[data-pane="source"] [data-region="${CSS.escape(name)}"]`),
      workspace?.querySelector(`[data-pane="output"] [data-line="${state.line}"]`),
    ])
      target?.scrollIntoView({ block: "center", inline: "nearest" });
    if (!playground.isWide) setIsResultShown(false);
  };
  return (
    <Result.Root
      isOpen={isResultShown && (playground.isRunning || result !== undefined)}
      isWide={isChartShown && result?.isPassed === true && search !== undefined}
    >
      <Result.Header
        onClose={() => {
          setIsResultShown(false);
          playground.runButtonRef.current?.focus({ preventScroll: true });
        }}
      />
      <Result.Body>
        {playground.isRunning ? (
          <Result.Skeleton>
            <StateGraph.Skeleton />
          </Result.Skeleton>
        ) : (
          result && (
            <>
              <Result.Section title={result.isPassed ? "Verdict" : "Issue"}>
                <Verdict result={result} />
              </Result.Section>
              {result.graphOmittedPast !== undefined && (
                <Result.Section title="States">
                  <p className="text-muted-foreground">
                    Graph omitted past {result.graphOmittedPast.toLocaleString()} states
                  </p>
                </Result.Section>
              )}
              {search && search.listedStates.length > 0 && (
                <Result.Section
                  title={result.isPassed ? "States" : "Steps to the failing state"}
                  count={search.listedStates.length}
                  action={
                    <ToggleGroup.Root
                      label="States view"
                      value={isChartShown ? "chart" : "list"}
                      onValueChange={(value) => setIsChartShown(value === "chart")}
                      className="-my-1 rounded-lg"
                    >
                      <ToggleGroup.Item value="list" label="List" className="size-6 rounded-md">
                        <ListBullets />
                      </ToggleGroup.Item>
                      <ToggleGroup.Item value="chart" label="Chart" className="size-6 rounded-md">
                        <TreeStructure />
                      </ToggleGroup.Item>
                    </ToggleGroup.Root>
                  }
                  className="min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)]"
                >
                  {isChartShown ? (
                    <Statechart
                      search={search}
                      className="-mx-2 px-2 pb-2"
                      path={path}
                      onHover={hoverState}
                      onSelect={reveal}
                    />
                  ) : (
                    <StateGraph.Root
                      search={search}
                      className="-mx-2 px-2 pb-2"
                      path={path}
                      onHover={hoverState}
                      onSelect={reveal}
                    />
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
