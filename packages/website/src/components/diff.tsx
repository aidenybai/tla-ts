import type { ReactNode } from "react";
import { cn } from "cn";
import type { DiffHunk } from "@/lib/site-data";
import { CodeLine, LineNumber } from "./code-line";

const SIGNS = { addition: "+", deletion: "−", context: " " };

interface RootProps {
  children: ReactNode;
}

const DiffRoot = (props: RootProps) => (
  <div className="overflow-hidden rounded-[18px] bg-card font-mono text-code/[1.7] text-foreground shadow-raised [tab-size:2]">
    {props.children}
  </div>
);

interface HeaderProps {
  path: string;
  hunks: DiffHunk[];
}

const DiffHeader = (props: HeaderProps) => {
  const lines = props.hunks.flatMap((hunk) => hunk.lines);
  const additions = lines.filter((line) => line.kind === "addition").length;
  const deletions = lines.filter((line) => line.kind === "deletion").length;
  return (
    <div className="flex items-center justify-between gap-4 border-b px-4 py-2 text-xs/5">
      <span className="truncate text-faint">{props.path}</span>
      <span className="shrink-0 tabular-nums">
        <span aria-hidden>
          <span className="text-success">+{additions}</span>{" "}
          <span className="text-destructive">−{deletions}</span>
        </span>
        <span className="sr-only">
          {additions} lines added, {deletions} removed
        </span>
      </span>
    </div>
  );
};

interface HunkProps {
  hunk: DiffHunk;
}

const DiffHunk = (props: HunkProps) => (
  <code className="block py-2 [&+&]:border-t">
    {props.hunk.lines.map((line) => (
      <span
        key={`${line.kind} ${line.number}`}
        className={cn(
          "flex gap-x-2 px-4",
          line.kind === "addition" && "bg-success/10",
          line.kind === "deletion" && "bg-destructive/10",
        )}
      >
        <span className="flex min-w-[4ch] shrink-0 justify-end">
          <LineNumber number={line.number} />
        </span>
        <span
          className={cn(
            "w-[1ch] shrink-0 select-none",
            line.kind === "addition" && "text-success",
            line.kind === "deletion" && "text-destructive",
          )}
        >
          {SIGNS[line.kind]}
        </span>
        <CodeLine tokens={line.tokens} className="min-w-0 flex-1" />
      </span>
    ))}
  </code>
);

export const Diff = {
  Root: DiffRoot,
  Header: DiffHeader,
  Hunk: DiffHunk,
};
