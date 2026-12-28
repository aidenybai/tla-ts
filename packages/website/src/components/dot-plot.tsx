import type { ReactNode } from "react";
import { cn } from "cn";
import { createPartsContext } from "@/lib/utils";

interface Tick {
  label: string;
  share: number;
}

interface PlotState {
  ticks: Tick[];
}

const plotContext = createPartsContext<PlotState>("DotPlot");

interface RootProps {
  ticks: Tick[];
  children: ReactNode;
}

const DotPlotRoot = (props: RootProps) => (
  <plotContext.PartsContext value={{ ticks: props.ticks }}>
    <div className="text-sm tabular-nums">{props.children}</div>
  </plotContext.PartsContext>
);

const ROW_CLASS_NAME =
  "grid grid-cols-[1fr_auto] gap-x-5 sm:grid-cols-[7.5rem_minmax(0,1fr)_8.5rem]";

const PLOT_CLASS_NAME = "relative mx-1.5 max-sm:order-last max-sm:col-span-2";

const DOT_CLASS_NAME =
  "absolute top-1/2 size-2.5 -translate-1/2 rounded-full transition-[left] duration-300 ease-out motion-reduce:transition-none";

const TLA_TS_DOT_CLASS_NAME =
  "bg-foreground forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]";

const RIVAL_DOT_CLASS_NAME = "border-2 border-ring bg-background";

const toPercent = (share: number) => `${share * 100}%`;

interface RowsProps {
  children: ReactNode;
}

const DotPlotRows = (props: RowsProps) => <ul>{props.children}</ul>;

interface RowProps {
  name: string;
  detail: string;
  result: string;
  note: string;
  tlaTsShare: number | undefined;
  rivalShare: number | undefined;
}

const DotPlotRow = (props: RowProps) => {
  const plot = plotContext.useParts();
  return (
    <li className={cn(ROW_CLASS_NAME, "max-sm:py-1.5")}>
      <div className="flex flex-col justify-center py-1.5 leading-5">
        <span className="text-foreground">{props.name}</span>
        <span className="text-xs text-faint">{props.detail}</span>
      </div>
      <div aria-hidden className={cn(PLOT_CLASS_NAME, "max-sm:h-6")}>
        {plot.ticks.map((tick) => (
          <span
            key={tick.label}
            style={{ left: toPercent(tick.share) }}
            className="absolute inset-y-0 border-l border-muted"
          />
        ))}
        {props.tlaTsShare !== undefined && props.rivalShare !== undefined && (
          <span
            style={{
              left: toPercent(Math.min(props.tlaTsShare, props.rivalShare)),
              width: toPercent(Math.abs(props.tlaTsShare - props.rivalShare)),
            }}
            className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-input transition-[left,width] duration-300 ease-out motion-reduce:transition-none forced-colors:bg-[GrayText]"
          />
        )}
        {props.rivalShare !== undefined && (
          <span
            style={{ left: toPercent(props.rivalShare) }}
            className={cn(DOT_CLASS_NAME, RIVAL_DOT_CLASS_NAME)}
          />
        )}
        {props.tlaTsShare !== undefined && (
          <span
            style={{ left: toPercent(props.tlaTsShare) }}
            className={cn(DOT_CLASS_NAME, TLA_TS_DOT_CLASS_NAME)}
          />
        )}
      </div>
      <div className="flex flex-col justify-center py-1.5 text-right leading-5">
        <span className="text-foreground">{props.result}</span>
        <span className="text-xs text-faint">{props.note}</span>
      </div>
    </li>
  );
};

const DotPlotAxis = () => {
  const plot = plotContext.useParts();
  return (
    <div aria-hidden className={cn(ROW_CLASS_NAME, "text-xs text-faint")}>
      <div className={cn(PLOT_CLASS_NAME, "h-7 border-t border-input sm:col-start-2")}>
        {plot.ticks.map((tick) => (
          <span
            key={tick.label}
            style={{ left: toPercent(tick.share) }}
            className="absolute top-1.5 -translate-x-1/2 whitespace-nowrap"
          >
            {tick.label}
          </span>
        ))}
      </div>
    </div>
  );
};

interface LegendProps {
  rival: string;
}

const DotPlotLegend = (props: LegendProps) => (
  <div className="flex gap-4 text-sm text-muted-foreground">
    <span className="flex items-center gap-2">
      <span className={cn("size-2.5 rounded-full", TLA_TS_DOT_CLASS_NAME)} />
      TLA-ts
    </span>
    <span className="flex items-center gap-2">
      <span className={cn("size-2.5 rounded-full", RIVAL_DOT_CLASS_NAME)} />
      {props.rival}
    </span>
  </div>
);

export const DotPlot = {
  Root: DotPlotRoot,
  Legend: DotPlotLegend,
  Rows: DotPlotRows,
  Row: DotPlotRow,
  Axis: DotPlotAxis,
};
