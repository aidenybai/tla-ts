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
  <th className={cn("h-9 px-4 font-normal whitespace-nowrap not-last:border-e", props.className)}>
    {props.children}
  </th>
);

const TableBody = (props: PartProps) => <tbody>{props.children}</tbody>;

const TableRow = (props: PartProps) => (
  <tr className="border-b last:border-b-0 hover:bg-muted/50 max-sm:flex max-sm:flex-col max-sm:py-1.5">
    {props.children}
  </tr>
);

const TableCell = (props: CellProps) => (
  <td
    className={cn(
      "h-10 px-4 py-2.5 align-middle max-sm:h-auto max-sm:py-1 sm:not-last:border-e [&_code]:box-decoration-clone [&_code]:whitespace-normal",
      props.className,
    )}
  >
    {props.children}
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
