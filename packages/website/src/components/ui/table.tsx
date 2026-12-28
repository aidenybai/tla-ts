import type { ReactNode } from "react";
import { cn } from "cn";

interface PartProps {
  children: ReactNode;
}

const TableRoot = (props: PartProps) => (
  <div className="relative overflow-x-auto rounded-[0.875rem] border">
    <table className="w-full border-collapse text-left text-sm text-foreground tabular-nums">
      {props.children}
    </table>
  </div>
);

const TableHead = (props: PartProps) => (
  <thead className="bg-muted">
    <tr className="border-b max-sm:hidden">{props.children}</tr>
  </thead>
);

interface CellProps {
  className?: string;
  children: ReactNode;
}

const TableHeadCell = (props: CellProps) => (
  <th className={cn("h-9 px-3.5 font-normal whitespace-nowrap not-last:border-e", props.className)}>
    {props.children}
  </th>
);

const TableBody = (props: PartProps) => <tbody>{props.children}</tbody>;

const TableRow = (props: PartProps) => (
  <tr className="border-b last:border-b-0 hover:bg-muted/50 max-sm:flex max-sm:flex-col max-sm:py-2">
    {props.children}
  </tr>
);

interface BodyCellProps extends CellProps {
  label?: string;
}

const TableCell = (props: BodyCellProps) => (
  <td
    className={cn(
      "h-10 px-4 sm:px-3.5 py-2.5 align-middle max-sm:h-auto max-sm:py-1 max-sm:first:font-medium max-sm:wrap-anywhere pointer-coarse:first:[&_a]:-my-3.5 pointer-coarse:first:[&_a]:py-3.5 sm:pointer-coarse:h-11 sm:not-last:border-e [&_code]:box-decoration-clone [&_code]:wrap-anywhere [&_code]:whitespace-normal",
      props.label !== undefined &&
        "max-sm:grid max-sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] max-sm:gap-x-3 max-sm:has-[div:empty]:hidden",
      props.className,
    )}
  >
    {props.label === undefined ? (
      props.children
    ) : (
      <>
        <span className="text-faint sm:hidden">{props.label}</span>
        <div className="sm:contents">{props.children}</div>
      </>
    )}
  </td>
);

export const Table = {
  Root: TableRoot,
  Head: TableHead,
  HeadCell: TableHeadCell,
  Body: TableBody,
  Row: TableRow,
  Cell: TableCell,
};
