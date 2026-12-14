import { IconBug, IconTriangleFill } from "@pierre/icons";
import { useMemo } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";
import { getTraceSearch, type SearchState, type TraceStep } from "@/lib/search";
import { Statechart } from "./statechart";

const NO_COLORS = {};
const LINE_HEIGHT = 18;

interface BugChartProps {
  trace: TraceStep[];
}

export const BugChart = (props: BugChartProps) => {
  const isNarrow = useMediaQuery("(max-width: 639px)");
  const search = useMemo(() => getTraceSearch(props.trace, () => undefined), [props.trace]);
  const card = useMemo(() => {
    const columns = Math.max(
      ...props.trace.flatMap((step) => step.variables.map((line) => line.length)),
    );
    const height = props.trace[0].variables.length * LINE_HEIGHT + 18;
    return {
      width: columns * 8 + 48,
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
              x={33}
              y={23 + index * LINE_HEIGHT}
              className="font-mono text-[13px] whitespace-pre"
            >
              {variable.name} = {variable.value}
            </text>
          ))}
        </g>
      ),
    };
  }, [props.trace]);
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
