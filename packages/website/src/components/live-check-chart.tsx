import { useMemo } from "react";
import { getExploredSearch, type Search } from "@/lib/search";
import { Statechart } from "./statechart";

const NO_COLORS = {};

interface LiveCheckChartProps {
  search: Search;
  isBugFramed: boolean;
}

export const LiveCheckChart = (props: LiveCheckChartProps) => {
  const explored = useMemo(() => getExploredSearch(props.search), [props.search]);
  return (
    <Statechart.Root
      search={explored}
      colors={NO_COLORS}
      onHover={() => {}}
      isBugFramed={props.isBugFramed}
      isInPage
    >
      <Statechart.Canvas shownCount={Infinity} />
      <Statechart.Controls />
    </Statechart.Root>
  );
};
