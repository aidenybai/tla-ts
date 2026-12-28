import { Fragment, type ReactNode } from "react";
import { cn } from "cn";

const HEAT_STOPS = [1, 3, 10, 30];

const getHeatColor = (timesLowest: number) => {
  const index = HEAT_STOPS.findLastIndex((stop) => stop <= timesLowest);
  const next = HEAT_STOPS[index + 1];
  if (next === undefined) return `var(--heat-${HEAT_STOPS.length})`;
  const share = Math.log(timesLowest / HEAT_STOPS[index]) / Math.log(next / HEAT_STOPS[index]);
  return `color-mix(in oklab, var(--heat-${index + 2}) ${(share * 100).toFixed(1)}%, var(--heat-${index + 1}))`;
};

interface BreakableNameProps {
  children: string;
}

const BreakableName = (props: BreakableNameProps) =>
  props.children.split(/(?<=[a-z])(?=[A-Z])/).map((part, index) => (
    <Fragment key={part}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));

interface PartProps {
  children: ReactNode;
}

interface RootProps extends PartProps {
  caption: string;
}

const MatrixRoot = (props: RootProps) => (
  <div className="overflow-x-auto max-sm:-mx-6">
    <table className="w-full min-w-[23.4rem] table-fixed border-collapse tabular-nums">
      <caption className="sr-only">{props.caption}</caption>
      {props.children}
    </table>
  </div>
);

const MatrixHead = (props: PartProps) => (
  <thead className="proportional-nums">
    <tr className="border-b border-input">
      <th
        scope="col"
        className="w-[4.75rem] pb-2 text-left align-bottom text-[0.625rem]/3.5 font-normal text-faint max-sm:pl-2 sm:w-32 sm:text-[0.8125rem]/4.5"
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
      "pr-1 pb-2 text-right align-bottom text-[0.625rem]/3.5 sm:pr-1.5 sm:text-[0.8125rem]/4.5",
      props.isHighlighted ? "font-semibold text-foreground" : "font-normal text-faint",
    )}
  >
    <BreakableName>{props.children}</BreakableName>
  </th>
);

const MatrixBody = (props: PartProps) => <tbody>{props.children}</tbody>;

interface RowProps extends PartProps {
  name: string;
  detail: string;
  isSorted: boolean;
  onSort: () => void;
}

const MatrixRow = (props: RowProps) => (
  <tr onClick={props.onSort} className="group cursor-pointer border-b">
    <th
      scope="row"
      className="sticky left-0 z-10 bg-background py-1 pr-1 text-left align-middle font-normal max-sm:pl-2"
    >
      <button
        type="button"
        aria-pressed={props.isSorted}
        className="flex w-full cursor-pointer flex-col rounded-xs text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-faint"
      >
        <span
          className={cn(
            "text-[0.6875rem]/4 text-foreground decoration-faint decoration-dotted underline-offset-3 group-hover:underline sm:text-[0.8125rem]/4.5",
            props.isSorted && "font-semibold",
          )}
        >
          <BreakableName>{props.name}</BreakableName>
        </span>
        <span className="text-[0.625rem]/3.5 text-faint sm:text-xs/4">{props.detail}</span>
      </button>
    </th>
    {props.children}
  </tr>
);

interface CellProps {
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
      "h-11 pr-1 text-right align-middle text-[0.6875rem]/4 sm:pr-1.5 sm:text-[0.8125rem]/4.5",
      props.isHighlighted ? "font-semibold text-foreground" : "text-prose",
      props.isTimeout && "timeout-hatch text-muted-foreground",
    )}
  >
    {props.children}
  </td>
);

interface AmountProps {
  children: string;
  unit: string;
}

const MatrixAmount = (props: AmountProps) => (
  <span className="block whitespace-nowrap [word-spacing:-0.08em] sm:tracking-tight">
    {props.children}
    <span className="max-sm:hidden">&nbsp;{props.unit}</span>
  </span>
);

const MatrixRatio = (props: PartProps) => (
  <span className="block text-[0.625rem]/3.5 font-normal whitespace-nowrap text-muted-foreground sm:text-xs/4">
    {props.children}
  </span>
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
