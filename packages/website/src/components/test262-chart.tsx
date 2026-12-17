import { useState, type PointerEvent } from "react";
import { cn } from "cn";
import { getTest262Percent, getTest262Share, TEST262_RUNS } from "@/lib/test262";

const TICK_PERCENT = 20;
const LAST_INDEX = TEST262_RUNS.length - 1;
const AXIS_PERCENT =
  Math.ceil((Math.max(...TEST262_RUNS.map(getTest262Share)) * 100) / TICK_PERCENT) * TICK_PERCENT;
const TICKS = [...Array(AXIS_PERCENT / TICK_PERCENT + 1).keys()].map(
  (index) => AXIS_PERCENT - index * TICK_PERCENT,
);

const getX = (index: number) => (index / LAST_INDEX) * 100;
const getY = (run: (typeof TEST262_RUNS)[number]) =>
  100 - ((getTest262Share(run) * 100) / AXIS_PERCENT) * 100;

const LINE = TEST262_RUNS.map((run, index) => {
  if (index === 0) return `M0 ${getY(run)}`;
  const middle = (getX(index - 1) + getX(index)) / 2;
  return `C${middle} ${getY(TEST262_RUNS[index - 1])} ${middle} ${getY(run)} ${getX(index)} ${getY(run)}`;
}).join(" ");

const WIDE_GAP_PERCENT = 13;
const NARROW_GAP_PERCENT = 26;

interface LabelTick {
  label: string;
  index: number;
}

const getSpacedLabels = (ticks: LabelTick[], gapPercent: number) => {
  const kept: LabelTick[] = [];
  for (let position = ticks.length - 1; position >= 0; position--) {
    const tick = ticks[position];
    if (kept.length === 0 || getX(kept[kept.length - 1].index) - getX(tick.index) >= gapPercent) {
      kept.push(tick);
    }
  }
  return kept.reverse();
};

const FIRST_OF_DATES = TEST262_RUNS.flatMap((run, index) =>
  run.label === TEST262_RUNS[index - 1]?.label ? [] : [{ label: run.label, index }],
);
const NARROW_LABELS = new Set(
  getSpacedLabels(FIRST_OF_DATES, NARROW_GAP_PERCENT).map((tick) => tick.label),
);
const DAY_END_RUNS = TEST262_RUNS.filter(
  (run, index) => run.date !== TEST262_RUNS[index + 1]?.date,
);
const DATE_TICKS = getSpacedLabels(FIRST_OF_DATES, WIDE_GAP_PERCENT).map((tick) => ({
  ...tick,
  isTight: !NARROW_LABELS.has(tick.label),
}));

export const Test262Chart = () => {
  const [hoveredIndex, setHoveredIndex] = useState<number | undefined>(undefined);
  const activeIndex = hoveredIndex ?? LAST_INDEX;
  const active = TEST262_RUNS[activeIndex];
  const hover = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
    setHoveredIndex(Math.round(ratio * LAST_INDEX));
  };
  return (
    <figure className="flex flex-col gap-4">
      <figcaption className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-sm">
        <span className="text-lg font-medium text-foreground tabular-nums">
          {getTest262Percent(active)}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {`(${active.passed.toLocaleString("en-US")} / ${active.total.toLocaleString("en-US")} passing)`}
        </span>
        <span className="ml-auto text-faint">{active.dateLabel}</span>
      </figcaption>
      <div className="grid grid-cols-[auto_1fr] gap-x-3 text-xs text-faint tabular-nums">
        <div className="relative h-28 w-7">
          {TICKS.map((tick) => (
            <span
              key={tick}
              style={{ bottom: `${(tick / AXIS_PERCENT) * 100}%` }}
              className="absolute left-0 translate-y-1/2 leading-5"
            >
              {tick}%
            </span>
          ))}
        </div>
        <div
          className="relative h-28 touch-pan-y"
          onPointerMove={hover}
          onPointerDown={hover}
          onPointerLeave={() => setHoveredIndex(undefined)}
        >
          {TICKS.map((tick) => (
            <div
              key={tick}
              style={{ bottom: `${(tick / AXIS_PERCENT) * 100}%` }}
              className={cn(
                "absolute inset-x-0 border-t",
                tick === 0 ? "border-input" : "border-muted",
              )}
            />
          ))}
          <svg
            aria-hidden
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible text-foreground"
          >
            <defs>
              <linearGradient id="test262-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity={0.12} />
                <stop offset="1" stopColor="currentColor" stopOpacity={0} />
              </linearGradient>
            </defs>
            <path d={`${LINE} L100 100 L0 100 Z`} fill="url(#test262-area)" />
            <path
              d={LINE}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <div
            style={{ left: `${getX(activeIndex)}%` }}
            className={cn(
              "absolute -inset-y-2 border-l border-foreground",
              hoveredIndex === undefined && "hidden",
            )}
          />
          <div
            style={{ left: `${getX(activeIndex)}%`, top: `${getY(active)}%` }}
            className="absolute size-2 -translate-1/2 rounded-full bg-foreground ring-2 ring-background"
          />
        </div>
        <div className="relative col-start-2 mt-1 h-6">
          {DATE_TICKS.map((tick) => (
            <span
              key={tick.label}
              style={{ left: `${getX(tick.index)}%` }}
              className={cn(
                "absolute top-0 flex w-0 flex-col items-start gap-1",
                tick.isTight && "max-sm:hidden",
              )}
            >
              <span className="h-1.5 w-px bg-input" />
              <span
                className={cn(
                  "leading-5 whitespace-nowrap",
                  tick.index > 0 && "-translate-x-1/2",
                  tick.index === LAST_INDEX && "-translate-x-full",
                )}
              >
                {tick.label}
              </span>
            </span>
          ))}
        </div>
      </div>
      <div className="sr-only">
        <table>
          <caption>test262 tests passing at the end of each day</caption>
          <thead>
            <tr>
              <th className="font-normal">Date</th>
              <th className="font-normal">Passing</th>
              <th className="font-normal">Share</th>
            </tr>
          </thead>
          <tbody>
            {DAY_END_RUNS.map((run) => (
              <tr key={run.date}>
                <td>{run.dateLabel}</td>
                <td>{run.passed.toLocaleString("en-US")}</td>
                <td>{getTest262Percent(run)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
};
