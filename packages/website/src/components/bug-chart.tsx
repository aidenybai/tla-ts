import { IconBug, IconTriangleFill } from "@pierre/icons";
import { useMemo } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";
import { getTraceSearch, type SearchState, type TraceStep } from "@/lib/search";
import { Statechart } from "./statechart";

const NO_COLORS = {};
const LINE_HEIGHT = 18;

interface BugChartProps {
  trace: TraceStep[];
  columns: 1 | 2;
}

export const BugChart = (props: BugChartProps) => {
  const isNarrow = useMediaQuery("(max-width: 639px)");
  const search = useMemo(() => getTraceSearch(props.trace, () => undefined), [props.trace]);
  const card = useMemo(() => {
    const count = props.trace[0].variables.length;
    const rows = Math.ceil(count / props.columns);
    const getColumnWidth = (start: number) => {
      const lengths = props.trace.flatMap((step) =>
        step.variables.slice(start, start + rows).map((line) => line.length),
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
  }, [props.trace, props.columns]);
  return (
    <Statechart.Root
      search={search}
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
