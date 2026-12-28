import { cn } from "cn";
import { benchmarks } from "virtual:site-data";
import { formatRatio, TLA_TS, TLC } from "@/lib/checkers";

const ROWS = benchmarks
  .map((benchmark) => ({
    ...benchmark,
    speedup: benchmark.tlcSeconds / benchmark.tlaTsSeconds,
  }))
  .toSorted((first, second) => second.speedup - first.speedup);

const HEAD_CLASS_NAME = "pb-2 font-normal text-faint";
const CELL_CLASS_NAME = "pt-2 pb-6 sm:py-0";
const AMOUNT_CLASS_NAME = "ps-2.5 text-end sm:ps-4";

interface SecondsProps {
  amount: string;
}

const Seconds = (props: SecondsProps) => (
  <td className={cn(CELL_CLASS_NAME, AMOUNT_CLASS_NAME)}>
    {props.amount}
    <span className="text-faint">&nbsp;s</span>
  </td>
);

export const BenchmarkChart = () => (
  <div className="my-3 overflow-x-auto">
    <table className="w-full border-collapse text-start text-sm whitespace-nowrap text-foreground tabular-nums max-[22.5rem]:text-xs">
      <caption className="sr-only">
        Time to check each spec with one worker, compared with TLC
      </caption>
      <thead>
        <tr className="border-b border-input">
          <th scope="col" className={cn(HEAD_CLASS_NAME, "text-start")}>
            Spec
          </th>
          <td className="max-sm:absolute" />
          <th scope="col" className={cn(HEAD_CLASS_NAME, AMOUNT_CLASS_NAME)}>
            Speedup
          </th>
          <th scope="col" className={cn(HEAD_CLASS_NAME, AMOUNT_CLASS_NAME)}>
            {TLA_TS}
          </th>
          <th scope="col" className={cn(HEAD_CLASS_NAME, AMOUNT_CLASS_NAME)}>
            {TLC}
          </th>
        </tr>
      </thead>
      <tbody>
        {ROWS.map((row) => (
          <tr key={row.name} className="relative border-b sm:h-9">
            <th scope="row" className={cn(CELL_CLASS_NAME, "text-start font-normal")}>
              {row.name}
            </th>
            <td
              aria-hidden
              className="max-sm:absolute max-sm:inset-x-0 max-sm:bottom-2.5 sm:w-full sm:ps-4"
            >
              <div className="h-1.5 bg-foreground/8 sm:h-2.5 forced-colors:outline forced-colors:outline-[CanvasText]">
                <div
                  style={{ width: `${(row.speedup / ROWS[0].speedup) * 100}%` }}
                  className="h-full bg-[#2f7bf0] dark:bg-[#4d97ff] forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]"
                />
              </div>
            </td>
            <td className={cn(CELL_CLASS_NAME, AMOUNT_CLASS_NAME, "font-medium")}>
              {row.didTlcTimeOut && "> "}
              {formatRatio(row.speedup)}
            </td>
            <Seconds amount={row.tlaTsSeconds.toFixed(2)} />
            <Seconds
              amount={row.didTlcTimeOut ? `> ${row.tlcSeconds}` : row.tlcSeconds.toFixed(2)}
            />
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
