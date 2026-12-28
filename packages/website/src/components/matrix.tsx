import type { ReactNode } from "react";
import { cn } from "cn";
import { NumberText } from "@/components/ui/number-text";

const HEAT_STOPS = [1, 3, 10, 30];

const getHeatColor = (timesLowest: number) => {
  const index = HEAT_STOPS.findLastIndex((stop) => stop <= timesLowest);
  const next = HEAT_STOPS[index + 1];
  if (next === undefined) return `var(--heat-${HEAT_STOPS.length})`;
  const share = Math.log(timesLowest / HEAT_STOPS[index]) / Math.log(next / HEAT_STOPS[index]);
  return `color-mix(in oklab, var(--heat-${index + 2}) ${(share * 100).toFixed(1)}%, var(--heat-${index + 1}))`;
};

interface PartProps {
  children: ReactNode;
}

interface RootProps extends PartProps {
  caption: string;
}

const MatrixRoot = (props: RootProps) => (
  <div className="@container">
    <div className="@max-[36rem]:overflow-hidden @max-[36rem]:rounded-[0.875rem] @max-[36rem]:border">
      <table className="w-full border-collapse tabular-nums @max-[36rem]:block @min-[36rem]:table-fixed">
        <caption className="sr-only">{props.caption}</caption>
        {props.children}
      </table>
    </div>
  </div>
);

const MatrixHead = (props: PartProps) => (
  <thead className="proportional-nums @max-[36rem]:hidden">
    <tr className="border-b border-input">
      <th
        scope="col"
        className="w-32 pb-2 text-start align-bottom text-[0.8125rem]/4.5 font-normal text-faint"
      >
        Model
      </th>
      {props.children}
    </tr>
  </thead>
);

interface HeadCellProps {
  isHighlighted: boolean;
  children: string;
}

const MatrixHeadCell = (props: HeadCellProps) => (
  <th
    scope="col"
    className={cn(
      "pe-1.5 pb-2 text-end align-bottom text-[0.8125rem]/4.5",
      props.isHighlighted ? "font-semibold text-foreground" : "font-normal text-faint",
    )}
  >
    {props.children}
  </th>
);

const MatrixBody = (props: PartProps) => (
  <tbody className="@max-[36rem]:block">{props.children}</tbody>
);

interface RowProps extends PartProps {
  name: string;
  detail: string;
  isSorted: boolean;
  onSort: () => void;
}

const MatrixRow = (props: RowProps) => (
  <tr
    onClick={props.onSort}
    className="group cursor-pointer border-b @max-[36rem]:block @max-[36rem]:pb-2 @max-[36rem]:last:border-b-0"
  >
    <th
      scope="row"
      className="py-1 pe-1 text-start align-middle font-normal @max-[36rem]:block @max-[36rem]:p-0"
    >
      <button
        type="button"
        aria-pressed={props.isSorted}
        className="flex w-full cursor-pointer flex-col rounded-xs @min-[36rem]:items-start text-start focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-faint @max-[36rem]:min-h-11 @max-[36rem]:flex-row @max-[36rem]:items-center @max-[36rem]:justify-between @max-[36rem]:gap-3 @max-[36rem]:px-4 @max-[36rem]:focus-visible:-outline-offset-2"
      >
        <span
          className={cn(
            "text-sm text-foreground decoration-faint decoration-dotted underline-offset-3 group-hover:underline @min-[36rem]:text-[0.8125rem]/4.5",
            props.isSorted ? "font-semibold" : "@max-[36rem]:font-medium",
          )}
        >
          {props.name}
        </span>
        <NumberText className="text-xs/4 text-faint">{props.detail}</NumberText>
      </button>
    </th>
    {props.children}
  </tr>
);

interface CellProps {
  checker: string;
  isHighlighted: boolean;
  isTimeout?: boolean;
  timesLowest: number | undefined;
  children: ReactNode;
}

const MatrixCell = (props: CellProps) => (
  <td
    style={{
      backgroundColor:
        props.timesLowest === undefined || props.isTimeout
          ? undefined
          : getHeatColor(props.timesLowest),
    }}
    className={cn(
      "h-11 pe-1.5 text-end align-middle text-[0.8125rem]/4.5 @max-[36rem]:flex @max-[36rem]:h-8 @max-[36rem]:items-center @max-[36rem]:gap-2 @max-[36rem]:px-4",
      props.isHighlighted ? "font-semibold text-foreground" : "text-prose",
      props.isTimeout && "timeout-hatch text-muted-foreground",
    )}
  >
    <span className="me-auto proportional-nums @min-[36rem]:hidden">{props.checker}</span>
    {props.children}
  </td>
);

const MatrixAmount = (props: PartProps) => (
  <div>
    <NumberText className="[word-spacing:-0.08em] @min-[36rem]:tracking-tight">
      {props.children}
    </NumberText>
  </div>
);

const MatrixRatio = (props: PartProps) => (
  <div className="text-xs/4 font-normal text-muted-foreground @max-[36rem]:w-14">
    <NumberText>{props.children}</NumberText>
  </div>
);

export const Matrix = {
  Root: MatrixRoot,
  Head: MatrixHead,
  HeadCell: MatrixHeadCell,
  Body: MatrixBody,
  Row: MatrixRow,
  Cell: MatrixCell,
  Amount: MatrixAmount,
  Ratio: MatrixRatio,
};
