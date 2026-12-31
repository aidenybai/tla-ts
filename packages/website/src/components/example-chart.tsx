import { useMemo } from "react";
import { getExploredSearch, type Search } from "@/lib/search";
import { useMazeCard } from "./maze-card";
import type { MazeMap } from "./maze-scene";
import { Statechart } from "./statechart";

interface ExampleChartProps {
  search: Search | undefined;
  map: MazeMap;
  colors: Record<string, string>;
  shownCount: number;
  isBugFramed: boolean;
  onHover: (stateId: string | undefined) => void;
}

export const ExampleChart = (props: ExampleChartProps) => {
  const search = props.search;
  const explored = useMemo(() => search && getExploredSearch(search), [search]);
  const mazeCard = useMazeCard(search, props.map);
  if (explored === undefined) return null;
  return (
    <Statechart.Root
      search={explored}
      colors={props.colors}
      onHover={props.onHover}
      card={mazeCard}
      isBugFramed={props.isBugFramed}
      isInPage
    >
      <Statechart.Canvas shownCount={props.shownCount} />
      <Statechart.Controls />
    </Statechart.Root>
  );
};
