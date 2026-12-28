import { useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { APPLE_PLATFORM, createPartsContext } from "@/lib/utils";
import type { LineNote } from "@/lib/run-check";
import type { Search, SearchState } from "@/lib/search";
import { getLineHoveredName } from "@/lib/line-marks";
import type { OutputRow } from "@/lib/output-rows";
import type { Mark, Source } from "@/lib/site-data";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import type { RunState } from "@/hooks/use-run";
import { useTokenMorph } from "@/hooks/use-token-morph";
import { CodeComment, CodeFold, CodeLine } from "./code-line";
import { CopyButton } from "./copy-button";
import { RunIcon } from "./run-icon";
import { SearchCell } from "./search-cell";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { Tooltip } from "@/components/ui/tooltip";

const VIEWS = ["typescript", "tla", "statechart"] as const;
export type ModelView = (typeof VIEWS)[number];

const NO_MARKS: Mark[] = [];
const NO_COLORS = {};
const NO_PATH: SearchState[] = [];
const NO_LINES: number[] = [];

interface CodeState {
  source: Source;
  rows: OutputRow[];
  onToggleFold: (name: string) => void;
  lineMarks: Mark[][] | undefined;
  colors: Record<string, string>;
  isMultiline: boolean;
  activeLine: number | undefined;
  notes: LineNote[];
  search: Search | undefined;
  path: SearchState[];
  onHoverState: (stateId: string | undefined) => void;
  morphKey: string;
  scrubLines: number[];
}

const codeContext = createPartsContext<CodeState>("Code.Root");

interface RootProps {
  source: Source;
  rows?: OutputRow[];
  onToggleFold?: (name: string) => void;
  lineMarks?: Mark[][];
  colors?: Record<string, string>;
  activeLine?: number;
  notes?: LineNote[];
  search?: Search;
  path?: SearchState[];
  onHoverState?: (stateId: string | undefined) => void;
  /** Morphs the old tokens into the new ones when it changes. Defaults to the code. */
  morphKey?: string;
  /** Lines whose numbers can be dragged. Each carries `data-scrub`. */
  scrubLines?: number[];
  children: ReactNode;
}

const CodeRoot = (props: RootProps) => {
  const lines = props.source.lines;
  const rows = useMemo(
    () =>
      props.rows ?? lines.map((_tokens, index): OutputRow => ({ kind: "line", number: index + 1 })),
    [props.rows, lines],
  );
  const isMultiline = lines.length > 1;
  return (
    <codeContext.PartsContext
      value={{
        source: props.source,
        rows,
        onToggleFold: props.onToggleFold ?? (() => {}),
        lineMarks: props.lineMarks,
        colors: props.colors ?? NO_COLORS,
        isMultiline,
        activeLine: props.activeLine,
        notes: props.notes ?? [],
        search: props.search,
        path: props.path ?? NO_PATH,
        onHoverState: props.onHoverState ?? (() => {}),
        morphKey: props.morphKey ?? props.source.code,
        scrubLines: props.scrubLines ?? NO_LINES,
      }}
    >
      <div
        className={cn(
          "relative flex w-full flex-wrap gap-2 overflow-hidden bg-card pl-4 shadow-raised",
          isMultiline
            ? "rounded-[18px] py-4 pr-4"
            : "min-h-11 items-center rounded-[14px] py-1.5 pr-1.5",
        )}
      >
        {props.children}
      </div>
    </codeContext.PartsContext>
  );
};

const CodeContent = () => {
  const code = codeContext.useParts();
  const contentRef = useRef<HTMLElement>(null);
  const [hoveredName, setHoveredName] = useState<string>();
  useTokenMorph(contentRef, code.morphKey, code.colors);
  if (!code.isMultiline)
    return (
      <code className="min-w-0 flex-1 font-mono text-[13px]/[1.7] text-foreground">
        <CodeLine tokens={code.source.lines[0]} />
      </code>
    );
  const activeLine = code.path.at(0)?.line ?? code.activeLine;
  const rows = code.rows.map((row, index) => {
    if (row.kind === "comment")
      return (
        <CodeComment
          key={`comment ${row.text}`}
          text={row.text}
          className={cn(
            "text-faint",
            index > 0 && code.rows[index - 1].kind !== "comment" && "pt-[0.85em]",
          )}
        />
      );
    if (row.kind === "fold")
      return (
        <CodeFold
          key={`fold ${row.name}`}
          lineCount={row.lineCount}
          isOpen={row.isOpen}
          onToggle={() => code.onToggleFold(row.name)}
          className="text-faint"
        />
      );
    const marks = code.lineMarks?.at(row.number - 1) ?? NO_MARKS;
    return (
      <CodeLine
        key={row.number}
        tokens={code.source.lines[row.number - 1]}
        number={row.number}
        isNumberHidden
        marks={marks}
        hoveredName={getLineHoveredName(marks, hoveredName)}
        colors={code.colors}
        note={code.notes.find((note) => note.line === row.number)}
        isActive={activeLine === row.number}
        isScrubbable={code.scrubLines.includes(row.number)}
        isDimmed={code.path.length > 0 && code.path.every((state) => state.line !== row.number)}
        aside={
          code.search && (
            <SearchCell
              search={code.search}
              line={row.number}
              path={code.path}
              onHover={code.onHoverState}
              className="xl:hidden"
            />
          )
        }
        className={cn("-mr-4 -ml-4 pr-4 pl-4", index < 2 && "pr-14")}
      />
    );
  });
  return (
    <code
      ref={contentRef}
      data-hovering-name={hoveredName === undefined ? undefined : ""}
      onPointerMove={(event) => {
        if (event.movementX === 0 && event.movementY === 0) return;
        if (!(event.target instanceof HTMLElement)) return setHoveredName(undefined);
        const line = Number(event.target.closest<HTMLElement>("[data-line]")?.dataset.line);
        setHoveredName(event.target.dataset.region ?? code.lineMarks?.at(line - 1)?.at(0)?.name);
      }}
      onPointerLeave={() => setHoveredName(undefined)}
      className="@container relative block w-full min-w-0 font-mono text-code/[1.7] text-foreground"
    >
      {rows}
    </code>
  );
};

interface HeaderProps {
  children: ReactNode;
}

const CodeHeader = (props: HeaderProps) => (
  <div className="relative z-10 -mt-4 -mr-4 -ml-4 flex font-sans w-[calc(100%+2rem)] shrink-0 items-center gap-1.5 border-b max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] bg-card py-2 pr-2.5 pl-4 text-sm">
    {props.children}
  </div>
);

interface ViewsProps {
  view: ModelView;
  setView: (view: ModelView) => void;
}

const CodeViews = (props: ViewsProps) => (
  <ToggleGroup.Root
    label="View"
    variant="pill"
    value={props.view}
    onValueChange={(value) => props.setView(VIEWS.find((view) => view === value) ?? "typescript")}
    className="mr-1 -ml-1.5 max-sm:max-w-full max-sm:flex-wrap max-sm:rounded-[1.25rem] max-sm:justify-self-start"
  >
    <ToggleGroup.Item value="typescript">TypeScript</ToggleGroup.Item>
    <ToggleGroup.Item value="tla">TLA+</ToggleGroup.Item>
    <ToggleGroup.Item value="statechart">Statechart</ToggleGroup.Item>
  </ToggleGroup.Root>
);

interface ActionsProps {
  children: ReactNode;
}

const CodeActions = (props: ActionsProps) => {
  const code = codeContext.useParts();
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1.5",
        code.isMultiline && "absolute top-2.5 right-2.5",
      )}
    >
      {props.children}
    </div>
  );
};

interface RunProps {
  state: RunState;
  isSuggested?: boolean;
  onRun: () => void;
}

const CodeRun = (props: RunProps) => {
  const isHydrated = useIsHydrated();
  const isRunning = props.state === "running";
  const label = isRunning ? "Running" : props.state === "done" ? "Run again" : "Run";
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        closeOnClick={false}
        render={
          <Button
            variant={props.state === "idle" ? "success" : "outline"}
            size="icon"
            data-run
            aria-label={label}
            disabled={!isHydrated}
            aria-disabled={isRunning}
            aria-busy={isRunning}
            onClick={() => !isRunning && props.onRun()}
            className={cn(
              props.isSuggested &&
                !isRunning &&
                "motion-safe:animate-pulse-ring motion-reduce:ring-3 motion-reduce:ring-success/40",
            )}
          />
        }
      >
        <RunIcon state={props.state} />
      </Tooltip.Trigger>
      <Tooltip.Content>
        {label}
        {isHydrated && !isRunning && (
          <Kbd isInline>{APPLE_PLATFORM.test(navigator.platform) ? "⌘↵" : "Ctrl ↵"}</Kbd>
        )}
      </Tooltip.Content>
    </Tooltip.Root>
  );
};

const CodeCopy = () => <CopyButton text={codeContext.useParts().source.code} />;

export const Code = {
  Root: CodeRoot,
  Content: CodeContent,
  Header: CodeHeader,
  Views: CodeViews,
  Actions: CodeActions,
  Run: CodeRun,
  Copy: CodeCopy,
};
