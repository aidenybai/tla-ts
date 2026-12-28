import { Fragment, useRef } from "react";
import { cn } from "cn";
import { benchmarks } from "virtual:site-data";
import { useInView } from "@/hooks/use-in-view";
import { formatRatio } from "@/lib/checkers";

const RACE_MS = 3000;

const AXIS_TICKS = [
  { share: 0, label: "0%" },
  { share: 0.5, label: "50%" },
  { share: 1, label: "100% of TLC’s time" },
];

export const BenchmarkChart = () => {
  const chartRef = useRef<HTMLElement>(null);
  const isInView = useInView(chartRef, { isOnce: true, amount: 0.6 });
  return (
    <figure
      ref={chartRef}
      className="my-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-3 text-sm tabular-nums sm:grid-cols-[auto_auto_1fr_auto]"
    >
      {benchmarks.map((benchmark) => (
        <Fragment key={benchmark.name}>
          <div className="flex flex-wrap justify-between gap-x-4 text-faint max-sm:col-span-2 max-sm:-mb-1.5 max-sm:not-first:mt-1.5 sm:contents">
            <span className="leading-5">{benchmark.name}</span>
            <span className="leading-5 sm:text-right">
              {benchmark.tlaTsSeconds.toFixed(3)}&nbsp;s vs TLC’s{" "}
              {benchmark.didTlcTimeOut
                ? `> ${benchmark.tlcSeconds}`
                : benchmark.tlcSeconds.toFixed(3)}
              &nbsp;s
            </span>
          </div>
          <div className="relative my-1.5 h-2 bg-accent forced-colors:outline forced-colors:outline-[CanvasText]">
            <div
              style={{
                scale: `${isInView ? 1 : 0} 1`,
                transitionDuration: `${RACE_MS}ms`,
              }}
              className="absolute inset-0 origin-left bg-border transition-[scale] ease-linear motion-reduce:transition-none"
            />
            <div
              style={{
                scale: `${isInView ? benchmark.tlaTsSeconds / benchmark.tlcSeconds : 0} 1`,
                transitionDuration: `${(benchmark.tlaTsSeconds / benchmark.tlcSeconds) * RACE_MS}ms`,
              }}
              className="absolute inset-0 origin-left bg-muted-foreground transition-[scale] ease-linear motion-reduce:transition-none forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]"
            />
          </div>
          <span
            style={{ transitionDelay: `${RACE_MS}ms` }}
            className={cn(
              "h-5 text-right leading-5 text-foreground transition-opacity duration-300 ease-out motion-reduce:transition-none",
              !isInView && "opacity-0",
            )}
          >
            {benchmark.didTlcTimeOut && "> "}
            {formatRatio(benchmark.tlcSeconds / benchmark.tlaTsSeconds)}
          </span>
        </Fragment>
      ))}
      <div className="@container relative h-8 border-t border-border sm:col-start-3">
        {AXIS_TICKS.map((tick) => (
          <span
            key={tick.share}
            style={{ left: `${tick.share * 100}%` }}
            className={cn(
              "absolute top-0 flex flex-col gap-1 text-xs font-medium whitespace-nowrap text-faint",
              tick.share === 0.5 && "-translate-x-1/2 items-center @max-[17.5rem]:hidden",
              tick.share === 1 && "-translate-x-full items-end",
            )}
          >
            <span className="h-1.5 w-px bg-border" />
            {tick.label}
          </span>
        ))}
      </div>
    </figure>
  );
};
