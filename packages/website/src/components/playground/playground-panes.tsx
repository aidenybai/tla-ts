import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, type ComponentProps, type ReactNode, type Ref } from "react";
import { cn } from "cn";
import { getLineHoveredName } from "@/lib/line-marks";
import { usePlaygroundView } from "@/lib/playground-view";
import { getStateNames } from "@/lib/search";
import type { Mark } from "@/lib/site-data";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { useSearchPath } from "@/hooks/use-search-path";
import { CodeEditor } from "./code-editor";
import { CodeComment, CodeFold, CodeLine } from "@/components/code-line";
import { Connector } from "@/components/connector";
import { usePlayground } from "./playground-context";
import { Button } from "@/components/ui/button";
import { Resizable } from "@/components/ui/resizable";

const LINE_HEIGHT_PX = 22;
const BUILT_PANE_HEIGHT_PX = 900;
const NO_MARKS: Mark[] = [];

interface OutputLineProps extends Omit<ComponentProps<typeof CodeLine>, "tokens"> {
  number: number;
}

const OutputLine = (props: OutputLineProps) => {
  const getTokens = usePlayground().getOutputTokens;
  const tokens = useMemo(() => getTokens(props.number), [getTokens, props.number]);
  return <CodeLine {...props} tokens={tokens} />;
};

interface PaneProps {
  name: string;
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}

const Pane = (props: PaneProps) => (
  <section
    ref={props.ref}
    data-pane={props.name}
    translate="no"
    className="size-full overflow-auto overscroll-contain p-4 outline-faint has-data-keyboard-focused:outline-2 has-data-keyboard-focused:-outline-offset-2 has-data-keyboard-focused:outline-solid"
  >
    {props.children}
  </section>
);

export const PlaygroundSource = () => {
  const playground = usePlayground();
  const hoveredName = usePlaygroundView((view) => view.hoveredName);
  const hoverName = usePlaygroundView((view) => view.hoverName);
  const isArrowsShown = usePlaygroundView((view) => view.isArrowsShown);
  const steps = useSearchPath(
    playground.result?.search,
    usePlaygroundView((view) => (view.mode === "code" ? view.hoveredStateId : undefined)),
  );
  const focusedNames = useMemo(() => steps.flatMap(getStateNames), [steps]);
  const paneRef = useRef<HTMLElement>(null);
  return (
    <Pane name="source" ref={paneRef}>
      <CodeEditor
        label="TypeScript source"
        scrollRef={paneRef}
        value={playground.source}
        tokens={playground.sourceTokens}
        onChange={playground.setSource}
        marks={playground.sourceMarks}
        hoveredName={hoveredName}
        isHighlighted={isArrowsShown}
        focusedNames={focusedNames}
        colors={playground.colors}
        onHover={hoverName}
      />
    </Pane>
  );
};

export const PlaygroundOutput = () => {
  const playground = usePlayground();
  const paneRef = useRef<HTMLElement>(null);
  const hoveredName = usePlaygroundView((view) => view.hoveredName);
  const hoverName = usePlaygroundView((view) => view.hoverName);
  const isArrowsShown = usePlaygroundView((view) => view.isArrowsShown);
  const search = playground.result?.search;
  const steps = useSearchPath(
    search,
    usePlaygroundView((view) => (view.mode === "code" ? view.hoveredStateId : undefined)),
  );
  const virtualizer = useVirtualizer({
    count: playground.outputRows.length,
    getScrollElement: () => paneRef.current,
    estimateSize: () => LINE_HEIGHT_PX,
    overscan: 20,
    initialRect: { width: 0, height: BUILT_PANE_HEIGHT_PX },
  });
  const rows = virtualizer.getVirtualItems();
  const outputRows = playground.outputRows;
  useEffect(() => {
    const failingLine = search?.states.find((found) => found.isFailing)?.line;
    const failingRow = outputRows.findIndex(
      (row) => row.kind === "line" && row.number === failingLine,
    );
    if (failingRow !== -1) virtualizer.scrollToIndex(failingRow, { align: "center" });
  }, [search, outputRows, virtualizer]);
  return (
    <Pane name="output" ref={paneRef}>
      {playground.isSkeleton && (
        <span role="status" className="sr-only">
          Compiling
        </span>
      )}
      {playground.error && (
        <div className="sticky top-0 z-10 -mx-4 -mt-4 mb-3 flex items-start gap-3 border-b bg-background px-4 py-3 text-sm">
          <p role="alert" className="min-w-0 flex-1 wrap-anywhere text-destructive">
            {playground.error}
          </p>
          {playground.retryCompile && <Button onClick={playground.retryCompile}>Try again</Button>}
        </div>
      )}
      <code
        aria-hidden={playground.isSkeleton || undefined}
        data-skeleton={playground.isSkeleton ? "" : undefined}
        onPointerOver={(event) => {
          if (!(event.target instanceof HTMLElement)) return hoverName(undefined);
          const line = Number(event.target.closest<HTMLElement>("[data-line]")?.dataset.line);
          hoverName(
            event.target.dataset.region ?? playground.outputLineMarks[line - 1]?.at(0)?.name,
          );
        }}
        onPointerDown={playground.loadHighlighter}
        onWheel={playground.loadHighlighter}
        onFocus={playground.loadHighlighter}
        onPointerLeave={() => hoverName(undefined)}
        style={{
          paddingTop: rows.at(0)?.start ?? 0,
          paddingBottom: virtualizer.getTotalSize() - (rows.at(-1)?.end ?? 0),
        }}
        className={cn(
          "@container block font-mono text-[13px]/[1.7] pointer-coarse:text-[16px]/[1.7] transition-opacity duration-150 ease-out",
          playground.isSkeleton ? "shimmer text-transparent select-none" : "text-foreground",
          playground.isOutputStale && "opacity-50 delay-200",
        )}
      >
        {rows.map((row) => {
          const output = outputRows[row.index];
          const marks =
            output.kind === "line"
              ? (playground.outputLineMarks.at(output.number - 1) ?? NO_MARKS)
              : NO_MARKS;
          return (
            <span
              key={row.key}
              ref={virtualizer.measureElement}
              data-index={row.index}
              className="block"
            >
              {output.kind === "line" && (
                <OutputLine
                  number={output.number}
                  marks={marks}
                  hoveredName={getLineHoveredName(marks, hoveredName)}
                  isHighlighted={isArrowsShown}
                  colors={playground.colors}
                  note={playground.result?.notes.find((note) => note.line === output.number)}
                  isActive={(steps.at(0)?.line ?? playground.result?.activeLine) === output.number}
                  isDimmed={steps.length > 0 && steps.every((step) => step.line !== output.number)}
                  className="-mr-4 -ml-4 pr-4 pl-4"
                />
              )}
              {output.kind === "comment" && (
                <CodeComment
                  text={output.text}
                  hasGutter
                  className={cn(
                    row.index > 0 && outputRows[row.index - 1].kind !== "comment" && "pt-[0.85em]",
                    !playground.isSkeleton && "text-faint",
                  )}
                />
              )}
              {output.kind === "fold" && (
                <CodeFold
                  lineCount={output.lineCount}
                  isOpen={output.isOpen}
                  hasGutter
                  isDisabled={playground.isSkeleton}
                  onToggle={() => playground.toggleFold(output.name)}
                  className={cn(!playground.isSkeleton && "text-faint")}
                />
              )}
            </span>
          );
        })}
      </code>
    </Pane>
  );
};

export const PlaygroundArrows = () => {
  const playground = usePlayground();
  const hoveredName = usePlaygroundView((view) => view.hoveredName);
  const isArrowsShown = usePlaygroundView((view) => view.isArrowsShown);
  const outputLines = useMemo(() => {
    const lines = new Map<string, number>();
    for (const [index, marks] of playground.outputLineMarks.entries()) {
      for (const mark of marks) if (!lines.has(mark.name)) lines.set(mark.name, index + 1);
    }
    return lines;
  }, [playground.outputLineMarks]);
  return (
    <Connector
      names={
        isArrowsShown
          ? Object.keys(playground.colors)
          : hoveredName === undefined
            ? []
            : [hoveredName]
      }
      hoveredName={hoveredName}
      colors={playground.colors}
      outputLines={outputLines}
      content={playground.outputRows}
    />
  );
};

interface PanesProps {
  source: ReactNode;
  output: ReactNode;
}

export const PlaygroundPanes = (props: PanesProps) => {
  const playground = usePlayground();
  const isHydrated = useIsHydrated();
  return isHydrated ? (
    <Resizable.Group orientation={playground.isWide ? "horizontal" : "vertical"}>
      <Resizable.Panel defaultSize="50%" minSize="20%">
        {props.source}
      </Resizable.Panel>
      <Resizable.Handle />
      <Resizable.Panel defaultSize="50%" minSize="20%">
        {props.output}
      </Resizable.Panel>
    </Resizable.Group>
  ) : (
    <div className="flex size-full max-md:flex-col">
      <div className="min-h-0 min-w-0 flex-1">{props.source}</div>
      <div className="shrink-0 bg-border max-md:h-px md:w-px" />
      <div className="min-h-0 min-w-0 flex-1">{props.output}</div>
    </div>
  );
};
