import { useRef, useState, type PointerEvent } from "react";
import { cn } from "cn";
import { benchmarks } from "virtual:site-data";
import { BenchmarksLink } from "@/components/project-links";
import { useInView } from "@/hooks/use-in-view";
import { formatRatio, TIMEOUT_SECONDS, TLA_TS, TLC } from "@/lib/checkers";
import type { Benchmark } from "@/lib/site-data";

const RACE_MS = 3000;

const TOTAL = {
  name: `${benchmarks.length} specs`,
  tlaTsSeconds: benchmarks.reduce((sum, benchmark) => sum + benchmark.tlaTsSeconds, 0),
  tlcSeconds: benchmarks.reduce((sum, benchmark) => sum + benchmark.tlcSeconds, 0),
  didTlcTimeOut: benchmarks.some((benchmark) => benchmark.didTlcTimeOut),
} satisfies Benchmark;

const secondsFormat = new Intl.NumberFormat("en-US", {
  minimumSignificantDigits: 3,
  maximumSignificantDigits: 3,
});

const getSpeedup = (benchmark: Benchmark) => {
  const speedup = benchmark.tlcSeconds / benchmark.tlaTsSeconds;
  return benchmark.didTlcTimeOut ? `Over ${Math.floor(speedup)}×` : formatRatio(speedup);
};
const getTlaTsTime = (benchmark: Benchmark) =>
  `${secondsFormat.format(benchmark.tlaTsSeconds)}\u00a0s`;
const getTlcTime = (benchmark: Benchmark) =>
  benchmark.didTlcTimeOut
    ? `over ${Math.floor(benchmark.tlcSeconds)}\u00a0s`
    : `${secondsFormat.format(benchmark.tlcSeconds)}\u00a0s`;

const getBenchmarkAt = (seconds: number) => {
  let end = 0;
  return benchmarks.find((benchmark) => {
    end += benchmark.tlcSeconds;
    return seconds < end;
  });
};

const LANE_CLASS_NAME =
  "flex h-10 transition-[clip-path] ease-linear motion-reduce:transition-none";
const SPEC_CLASS_NAME =
  "basis-0 transition-opacity duration-150 ease-out motion-reduce:transition-none forced-colors:forced-color-adjust-none";

interface LaneLabelProps {
  name: string;
  time: string;
}

const LaneLabel = (props: LaneLabelProps) => (
  <p className="mb-1.5 flex gap-2">
    <span className="font-medium text-foreground">{props.name}</span>
    <span className="text-muted-foreground tabular-nums">{props.time}</span>
  </p>
);

export const BenchmarkChart = () => {
  const chartRef = useRef<HTMLElement>(null);
  const isInView = useInView(chartRef, { isOnce: true, amount: 0.6 });
  const [hovered, setHovered] = useState<Benchmark | undefined>(undefined);
  const active = hovered ?? TOTAL;
  const clipPath = isInView ? "inset(0)" : "inset(0 100% 0 0)";
  const hover = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setHovered(getBenchmarkAt(((event.clientX - box.left) / box.width) * TOTAL.tlcSeconds));
  };
  const getOpacity = (benchmark: Benchmark) =>
    hovered !== undefined && hovered !== benchmark && "opacity-30";
  return (
    <figure ref={chartRef} className="my-3 text-sm">
      <figcaption className="flex items-baseline gap-x-1.5 gap-y-1 max-[24rem]:flex-col">
        <span className="text-lg font-medium text-foreground tabular-nums">
          {getSpeedup(active)} faster
        </span>
        <span className="text-muted-foreground">
          than {TLC} on {active.name}
        </span>
      </figcaption>
      <div aria-hidden className="mt-4">
        <LaneLabel name={TLA_TS} time={getTlaTsTime(active)} />
        <div
          style={{
            width: `${(TOTAL.tlaTsSeconds / TOTAL.tlcSeconds) * 100}%`,
            clipPath,
            transitionDuration: `${(TOTAL.tlaTsSeconds / TOTAL.tlcSeconds) * RACE_MS}ms`,
          }}
          className={cn(LANE_CLASS_NAME, "mb-4")}
        >
          {benchmarks.map((benchmark) => (
            <div
              key={benchmark.name}
              style={{ flexGrow: benchmark.tlaTsSeconds }}
              className={cn(
                SPEC_CLASS_NAME,
                "bg-foreground forced-colors:bg-[CanvasText]",
                getOpacity(benchmark),
              )}
            />
          ))}
        </div>
        <LaneLabel name={TLC} time={getTlcTime(active)} />
        <div
          style={{ clipPath, transitionDuration: `${RACE_MS}ms` }}
          className={cn(LANE_CLASS_NAME, "touch-pan-y gap-px sm:gap-0.5")}
          onPointerMove={hover}
          onPointerDown={hover}
          onPointerLeave={() => setHovered(undefined)}
        >
          {benchmarks.map((benchmark) => (
            <div
              key={benchmark.name}
              style={{ flexGrow: benchmark.tlcSeconds }}
              className={cn(
                SPEC_CLASS_NAME,
                benchmark.didTlcTimeOut
                  ? "bg-[repeating-linear-gradient(135deg,currentColor_0_2px,transparent_2px_6px)] text-faint/45 forced-colors:text-[CanvasText]"
                  : "bg-faint/45 forced-colors:bg-[CanvasText]",
                getOpacity(benchmark),
              )}
            />
          ))}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <BenchmarksLink />
        {TOTAL.didTlcTimeOut && (
          <span aria-hidden className="text-end text-xs text-faint">
            Unfinished after {TIMEOUT_SECONDS}&nbsp;s
          </span>
        )}
      </div>
      <div className="sr-only">
        <table>
          <caption>Time to check each spec with 1 worker</caption>
          <thead>
            <tr>
              <th scope="col">Spec</th>
              <th scope="col">{TLA_TS}</th>
              <th scope="col">{TLC}</th>
              <th scope="col">Speedup</th>
            </tr>
          </thead>
          <tbody>
            {[...benchmarks, TOTAL].map((benchmark) => (
              <tr key={benchmark.name}>
                <th scope="row">{benchmark.name}</th>
                <td>{getTlaTsTime(benchmark)}</td>
                <td>{getTlcTime(benchmark)}</td>
                <td>{getSpeedup(benchmark)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
};
