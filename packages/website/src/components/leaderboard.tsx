import type { ReactNode } from "react";
import { cn } from "cn";

interface PartProps {
  children: ReactNode;
}

interface RootProps extends PartProps {
  caption: string;
}

const LeaderboardRoot = (props: RootProps) => (
  <table className="w-full border-collapse text-left text-sm tabular-nums sm:text-base">
    <caption className="sr-only">{props.caption}</caption>
    {props.children}
  </table>
);

const HEAD_CELL_CLASS_NAME = "pb-2 align-bottom text-xs font-normal text-faint sm:text-sm";
const AMOUNT_CLASS_NAME = "pl-3 text-right sm:pl-6";

const LeaderboardHead = () => (
  <thead>
    <tr className="border-b border-input">
      <th scope="col" className={HEAD_CELL_CLASS_NAME}>
        <span className="sr-only">Rank</span>
      </th>
      <th scope="col" className={HEAD_CELL_CLASS_NAME}>
        Checker
      </th>
      <td className="w-full" />
      <th
        scope="col"
        className={cn(HEAD_CELL_CLASS_NAME, AMOUNT_CLASS_NAME, "sm:whitespace-nowrap")}
      >
        Geom. mean
      </th>
      <th scope="col" className={cn(HEAD_CELL_CLASS_NAME, AMOUNT_CLASS_NAME)}>
        Finished
      </th>
      <th
        scope="col"
        className={cn(HEAD_CELL_CLASS_NAME, AMOUNT_CLASS_NAME, "sm:whitespace-nowrap")}
      >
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

const LeaderboardRow = (props: RowProps) => (
  <tr
    className={cn(
      "h-10.5 border-b whitespace-nowrap",
      props.isHighlighted ? "font-semibold text-foreground" : "text-prose",
    )}
  >
    <td className="pr-2.5 text-xs font-normal text-faint sm:pr-4 sm:text-sm">{props.rank}</td>
    <th scope="row" className={cn("proportional-nums", !props.isHighlighted && "font-normal")}>
      {props.checker}
    </th>
    <td className="pl-3 sm:pl-6">
      <div className="h-2.5 bg-accent forced-colors:outline forced-colors:outline-[CanvasText]">
        <div
          style={{ width: `${props.share * 100}%` }}
          className={cn(
            "h-full transition-[width] duration-300 ease-out motion-reduce:transition-none forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]",
            props.isHighlighted ? "bg-foreground" : "bg-faint/45",
          )}
        />
      </div>
    </td>
    <td className={AMOUNT_CLASS_NAME}>{props.mean}</td>
    <td className={AMOUNT_CLASS_NAME}>{props.finished}</td>
    <td className={AMOUNT_CLASS_NAME}>{props.peakMemory}</td>
  </tr>
);

export const Leaderboard = {
  Root: LeaderboardRoot,
  Head: LeaderboardHead,
  Body: LeaderboardBody,
  Row: LeaderboardRow,
};
