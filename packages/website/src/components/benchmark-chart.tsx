import { cn } from "cn";
import { benchmarks } from "virtual:site-data";
import { BenchmarksLink } from "@/components/project-links";
import { formatRatio, TLA_TS, TLC } from "@/lib/checkers";
import type { Benchmark } from "@/lib/site-data";

const SPEC_TICKS = [10, 5, 0];
const SECONDS_PER_TICK = 50;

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

const getX = (seconds: number) => (seconds / TOTAL.tlcSeconds) * 100;
const getY = (finishedCount: number) => 100 - (finishedCount / benchmarks.length) * 100;

const SECONDS_TICKS = Array.from(
  { length: Math.floor(TOTAL.tlcSeconds / SECONDS_PER_TICK) + 1 },
  (_value, index) => index * SECONDS_PER_TICK,
);

interface Run {
  seconds: number;
  isFinished: boolean;
}

const getLine = (runs: Run[]) => {
  let seconds = 0;
  let finishedCount = 0;
  const steps = runs.map((run) => {
    seconds += run.seconds;
    if (run.isFinished) finishedCount++;
    return `H${getX(seconds)} V${getY(finishedCount)}`;
  });
  return `M0 100 ${steps.join(" ")}`;
};

const TLA_TS_LINE = getLine(
  benchmarks.map((benchmark) => ({ seconds: benchmark.tlaTsSeconds, isFinished: true })),
);
const TLC_LINE = getLine(
  benchmarks.map((benchmark) => ({
    seconds: benchmark.tlcSeconds,
    isFinished: !benchmark.didTlcTimeOut,
  })),
);
const TLA_TS_END = getX(TOTAL.tlaTsSeconds);
const TLC_END = getY(benchmarks.filter((benchmark) => !benchmark.didTlcTimeOut).length);

const DOT_CLASS_NAME = "absolute -translate-1/2 rounded-full";

export const BenchmarkChart = () => (
  <figure className="my-3 text-sm">
    <figcaption className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
      <span className="text-lg font-medium text-foreground">{getSpeedup(TOTAL)} faster</span>
      <span className="text-muted-foreground">
        than {TLC} on {TOTAL.name}
      </span>
    </figcaption>
    <div aria-hidden className="mt-3 text-xs text-faint">
      <p>Specs checked</p>
      <div className="mt-3 grid grid-cols-[auto_1fr] gap-x-3">
        <div className="relative h-48 w-4">
          {SPEC_TICKS.map((tick) => (
            <span
              key={tick}
              style={{ top: `${getY(tick)}%` }}
              className="absolute left-0 -translate-y-1/2 leading-5"
            >
              {tick}
            </span>
          ))}
        </div>
        <div className="relative h-48">
          {SPEC_TICKS.map((tick) => (
            <div
              key={tick}
              style={{ top: `${getY(tick)}%` }}
              className={cn(
                "absolute inset-x-0 border-t",
                tick === 0 ? "border-input" : "border-muted",
              )}
            />
          ))}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
          >
            <defs>
              <linearGradient id="benchmark-gap">
                <stop offset="0" stopColor="currentColor" stopOpacity={0.22} />
                <stop offset="1" stopColor="currentColor" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <path
              d={`${TLA_TS_LINE} H100 V100 Z ${TLC_LINE} H100 V100 Z`}
              fill="url(#benchmark-gap)"
              fillRule="evenodd"
              className="text-foreground"
            />
            <path
              d={TLC_LINE}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={TLA_TS_LINE}
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className="text-foreground"
            />
          </svg>
          <div
            style={{ left: `${TLA_TS_END}%`, top: 0 }}
            className={cn(
              DOT_CLASS_NAME,
              "size-2.5 bg-foreground ring-2 ring-background forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]",
            )}
          />
          <p
            style={{ left: `${TLA_TS_END}%` }}
            className="absolute top-1.5 ml-3 flex gap-1.5 text-sm text-muted-foreground"
          >
            <span className="font-medium text-foreground">{TLA_TS}</span>
            {getTlaTsTime(TOTAL)}
          </p>
          <div
            style={{ left: "100%", top: `${TLC_END}%` }}
            className={cn(DOT_CLASS_NAME, "size-2.5 border-[1.5px] border-current bg-background")}
          />
          <p
            style={{ top: `${TLC_END}%` }}
            className="absolute right-0 mt-4 max-[24rem]:mt-6 flex gap-1.5 text-sm text-muted-foreground"
          >
            <span className="font-medium">{TLC}</span>
            {getTlcTime(TOTAL)}
          </p>
        </div>
        <div className="relative col-start-2 mt-1.5 h-5">
          {SECONDS_TICKS.map((tick, index) => (
            <span
              key={tick}
              style={{ left: `${getX(tick)}%` }}
              className={cn(
                "absolute leading-5 whitespace-nowrap",
                index > 0 && "-translate-x-1/2",
                index % 2 === 1 && "max-[24rem]:hidden",
              )}
            >
              {tick}&nbsp;s
            </span>
          ))}
        </div>
      </div>
    </div>
    <div className="mt-3">
      <BenchmarksLink />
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
