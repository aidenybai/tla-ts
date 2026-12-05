import { useMemo } from "react";
import type { Search } from "@/lib/search";
import { useMazeCard } from "./maze-card";
import { Statechart } from "./statechart";

interface ExampleChartProps {
  search: Search | undefined;
  colors: Record<string, string>;
  shownCount: number;
  isBugFramed: boolean;
  onHover: (stateId: string | undefined) => void;
}

export const ExampleChart = (props: ExampleChartProps) => {
  const search = props.search;
  const explored = useMemo(
    () =>
      search && {
        ...search,
        listedStates: search.checkedStates,
        edges: search.edges.filter((edge) =>
          search.checkedStates.some(
            (found) => found.id === edge.toId && found.parentId === edge.fromId,
          ),
        ),
      },
    [search],
  );
  const mazeCard = useMazeCard(search);
  if (explored === undefined) return <Statechart.Loading />;
  return (
    <Statechart.Root
      search={explored}
      colors={props.colors}
      onHover={props.onHover}
      card={mazeCard}
      isBugFramed={props.isBugFramed}
    >
      <Statechart.Canvas shownCount={props.shownCount} />
      <Statechart.Controls />
    </Statechart.Root>
  );
};
