import type { ReactNode } from "react";
import { cn } from "cn";

interface PartProps {
  children: ReactNode;
}

const TableRoot = (props: PartProps) => (
  <div className="relative overflow-x-auto">
    <table className="w-full border-collapse text-left text-sm">{props.children}</table>
  </div>
);

const TableHead = (props: PartProps) => (
  <thead>
    <tr className="border-b border-foreground font-pixel text-[11px] uppercase text-muted-foreground max-sm:hidden">
      {props.children}
    </tr>
  </thead>
);

interface CellProps {
  className?: string;
  children: ReactNode;
}

const TableHeadCell = (props: CellProps) => (
  <th className={cn("py-2 pr-4 font-normal last:pr-0", props.className)}>{props.children}</th>
);

const TableBody = (props: PartProps) => <tbody>{props.children}</tbody>;

const TableRow = (props: PartProps) => (
  <tr className="border-b border-dotted border-input last:border-b-0 max-sm:flex max-sm:flex-col max-sm:py-2">
    {props.children}
  </tr>
);

const TableCell = (props: CellProps) => (
  <td className={cn("py-2 pr-4 align-top last:pr-0 max-sm:py-1", props.className)}>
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
