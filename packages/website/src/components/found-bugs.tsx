import { GitPullRequest } from "@phosphor-icons/react";
import { cn } from "cn";

const DIFF_SQUARES = 5;

const BUGS = [
  {
    project: "t3code",
    repository: "pingdotgg/t3code",
    url: "https://github.com/pingdotgg/t3code",
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "Effect",
    repository: "Effect-TS/effect",
    url: "https://github.com/Effect-TS/effect",
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "SolidJS",
    repository: "solidjs/solid",
    url: "https://github.com/solidjs/solid",
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "Ink",
    repository: "vadimdemedes/ink",
    url: "https://github.com/vadimdemedes/ink",
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "OpenTUI",
    repository: "anomalyco/opentui",
    url: "https://github.com/anomalyco/opentui",
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "TypeScript",
    repository: "microsoft/TypeScript",
    url: "https://github.com/microsoft/TypeScript",
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
];

const getDiffSquares = (additions: number, deletions: number) => {
  const total = additions + deletions;
  const added = total === 0 ? 0 : Math.round((additions / total) * DIFF_SQUARES);
  const deleted = total === 0 ? 0 : DIFF_SQUARES - added;
  return Array.from({ length: DIFF_SQUARES }, (_square, index) =>
    index < added ? "added" : index < added + deleted ? "deleted" : "neutral",
  );
};

export const FoundBugs = () => (
  <ul className="flex flex-col overflow-hidden rounded-xl border bg-card">
    {BUGS.map((bug) => (
      <li
        key={bug.repository}
        className="relative flex items-start gap-3 px-4 py-3 not-last:border-b has-[a:hover]:bg-muted/50"
      >
        <GitPullRequest className="mt-1 size-4 shrink-0 text-success" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <a
              href={bug.url}
              className="font-medium text-foreground outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:outline-solid focus-visible:after:-outline-offset-2 focus-visible:after:outline-faint"
            >
              {bug.project}
            </a>
            <span className="text-sm text-faint">{bug.repository}</span>
          </div>
          <p className="text-sm text-pretty text-muted-foreground">{bug.summary}</p>
        </div>
        <span className="mt-1 flex shrink-0 items-center gap-2 font-mono text-xs tabular-nums">
          <span aria-hidden className="flex gap-1.5">
            <span className="text-success">+{bug.additions}</span>
            <span className="text-destructive">−{bug.deletions}</span>
          </span>
          <span className="sr-only">
            {bug.additions} lines added, {bug.deletions} removed
          </span>
          <span aria-hidden className="flex gap-px max-sm:hidden">
            {getDiffSquares(bug.additions, bug.deletions).map((kind, index) => (
              <span
                key={index}
                className={cn(
                  "size-2 rounded-[2px]",
                  kind === "added" && "bg-success",
                  kind === "deleted" && "bg-destructive",
                  kind === "neutral" && "bg-border",
                )}
              />
            ))}
          </span>
        </span>
      </li>
    ))}
  </ul>
);
