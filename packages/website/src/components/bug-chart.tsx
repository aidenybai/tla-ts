import { IconBug, IconTriangleFill } from "@pierre/icons";
import { useMemo } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { Search, SearchState } from "@/lib/search";
import { Statechart } from "./statechart";

const NO_COLORS = {};
const LINE_HEIGHT = 18;

interface BugChartProps {
  search: Search;
  columns: 1 | 2;
}

export const BugChart = (props: BugChartProps) => {
  const isNarrow = useMediaQuery("(max-width: 639px)");
  const card = useMemo(() => {
    const states = props.search.listedStates;
    const count = states[0].variables.length;
    const rows = Math.ceil(count / props.columns);
    const getColumnWidth = (start: number) => {
      const lengths = states.flatMap((state) =>
        state.variables
          .slice(start, start + rows)
          .map((variable) => variable.name.length + 3 + variable.value.length),
      );
      return 16 + 8 * Math.max(...lengths);
    };
    const firstWidth = getColumnWidth(0);
    const height = rows * LINE_HEIGHT + 18;
    return {
      width: 32 + firstWidth + (rows < count ? getColumnWidth(rows) : 0),
      height,
      render: (state: SearchState) => (
        <g
          className={
            state.isFailing ? "fill-destructive text-destructive" : "fill-foreground text-faint"
          }
        >
          <g transform={`translate(10,${height / 2 - 7})`}>
            {state.isFailing ? (
              <IconBug size={14} />
            ) : state.parentId === undefined ? (
              <g transform="rotate(90 7 7)">
                <IconTriangleFill size={14} />
              </g>
            ) : null}
          </g>
          {state.variables.map((variable, index) => (
            <text
              key={variable.name}
              x={index < rows ? 33 : 33 + firstWidth}
              y={23 + (index % rows) * LINE_HEIGHT}
              className="font-mono text-[13px] whitespace-pre"
            >
              {variable.name} = {variable.value}
            </text>
          ))}
        </g>
      ),
    };
  }, [props.search, props.columns]);
  return (
    <Statechart.Root
      search={props.search}
      card={card}
      colors={NO_COLORS}
      onHover={() => {}}
      shouldFitOnResize
      isInPage
    >
      <Statechart.Canvas />
      <Statechart.Controls orientation={isNarrow ? "horizontal" : "vertical"} />
    </Statechart.Root>
  );
};
