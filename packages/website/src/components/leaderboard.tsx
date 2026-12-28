import type { ReactNode } from "react";
import { cn } from "cn";
import { NumberText } from "@/components/ui/number-text";

interface PartProps {
  children: ReactNode;
}

interface RootProps extends PartProps {
  caption: string;
}

const LeaderboardRoot = (props: RootProps) => (
  <div className="@container">
    <table className="w-full border-collapse text-start text-sm tabular-nums @min-[36rem]:text-base">
      <caption className="sr-only">{props.caption}</caption>
      {props.children}
    </table>
  </div>
);

const HEAD_CELL_CLASS_NAME =
  "pb-8 align-bottom text-xs font-normal text-faint @min-[36rem]:pb-2 @min-[36rem]:text-sm @min-[36rem]:whitespace-nowrap";
const AMOUNT_CLASS_NAME = "ps-2 text-end @min-[36rem]:ps-5";
const BAR_CLASS_NAME =
  "text-start @max-[36rem]:absolute @max-[36rem]:inset-x-0 @max-[36rem]:bottom-2 @max-[36rem]:p-0 @min-[36rem]:w-full @min-[36rem]:ps-5";

const LeaderboardHead = () => (
  <thead>
    <tr className="relative border-b border-input">
      <th scope="col" className={HEAD_CELL_CLASS_NAME}>
        <span className="sr-only">Rank</span>
      </th>
      <th scope="col" className={cn(HEAD_CELL_CLASS_NAME, "text-start")}>
        Checker
      </th>
      <th scope="col" className={cn(HEAD_CELL_CLASS_NAME, BAR_CLASS_NAME)}>
        Relative time
      </th>
      <th scope="col" className={cn(HEAD_CELL_CLASS_NAME, AMOUNT_CLASS_NAME)}>
        Geom. mean
      </th>
      <th scope="col" className={cn(HEAD_CELL_CLASS_NAME, AMOUNT_CLASS_NAME)}>
        Finished
      </th>
      <th scope="col" className={cn(HEAD_CELL_CLASS_NAME, AMOUNT_CLASS_NAME)}>
        Peak RAM
      </th>
    </tr>
  </thead>
);

const LeaderboardBody = (props: PartProps) => <tbody>{props.children}</tbody>;

interface RowProps {
  rank: number;
  checker: string;
  share: number;
  mean: string;
  finished: string;
  peakMemory: string;
  isHighlighted: boolean;
}

const ROW_CELL_CLASS_NAME = "pt-2.5 pb-6 @min-[36rem]:py-0";

const LeaderboardRow = (props: RowProps) => (
  <tr
    className={cn(
      "relative border-b whitespace-nowrap @min-[36rem]:h-10.5",
      props.isHighlighted ? "font-semibold text-foreground" : "text-prose",
    )}
  >
    <td
      className={cn(
        ROW_CELL_CLASS_NAME,
        "pe-2 text-xs font-normal text-faint @min-[36rem]:pe-4 @min-[36rem]:text-sm",
      )}
    >
      {props.rank}
    </td>
    <th
      scope="row"
      className={cn(
        ROW_CELL_CLASS_NAME,
        "text-start proportional-nums",
        !props.isHighlighted && "font-normal",
      )}
    >
      {props.checker}
    </th>
    <td className={BAR_CLASS_NAME}>
      <div
        role="img"
        aria-label={`${props.mean} the fastest time`}
        className="h-2 overflow-hidden bg-accent forced-colors:outline forced-colors:outline-[CanvasText] @min-[36rem]:h-2.5"
      >
        <div
          style={{ transform: `scaleX(${props.share})` }}
          className={cn(
            "h-full origin-left transition-transform duration-300 ease-out motion-reduce:transition-none forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]",
            props.isHighlighted ? "bg-foreground" : "bg-faint/45",
          )}
        />
      </div>
    </td>
    {[props.mean, props.finished, props.peakMemory].map((amount) => (
      <td key={amount} className={cn(ROW_CELL_CLASS_NAME, AMOUNT_CLASS_NAME)}>
        <NumberText>{amount}</NumberText>
      </td>
    ))}
  </tr>
);

export const Leaderboard = {
  Root: LeaderboardRoot,
  Head: LeaderboardHead,
  Body: LeaderboardBody,
  Row: LeaderboardRow,
};
