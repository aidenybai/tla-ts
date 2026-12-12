import { useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { useRun } from "@/hooks/use-run";
import type { getHighlightedLines } from "@/lib/highlighter";
import { jsTlaWorkerContext } from "@/lib/js-tla-worker";
import type { RunResult } from "@/lib/run-worker";
import { getCallName, getPath, type Search } from "@/lib/search";
import type { Mark, Source } from "@/lib/site-data";
import { createPartsContext } from "@/lib/utils";
import { CodeEditor } from "@/components/playground/code-editor";
import { Button } from "@/components/ui/button";
import { CodeLine } from "./code-line";
import { RunIcon } from "./run-icon";
import { Verdict } from "./verdict";

const NO_MARKS: Mark[] = [];
const NO_NAMES: string[] = [];
const NO_COLORS = {};
const NO_STYLE = {};
const DOT_LEGEND = [
  { label: "A test reaches it", className: "bg-foreground" },
  { label: "Only the checker reaches it", className: "bg-foreground/15" },
  { label: "On the way to the bug", className: "bg-destructive/40" },
  { label: "Breaks the rule", className: "bg-destructive" },
];
const TEST_CALL = /^\s+(\w+)\(\);$/gm;

interface LiveCheckState {
  label: string;
  code: string;
  tokens: Source["lines"];
  edit: (code: string) => void;
  result: RunResult | undefined;
  isRunning: boolean;
  isEdited: boolean;
  run: () => void;
}

const liveCheckContext = createPartsContext<LiveCheckState>("LiveCheck.Root");

interface RootProps {
  label: string;
  source: Source;
  fileName: string;
  children: ReactNode;
}

const LiveCheckRoot = (props: RootProps) => {
  const worker = jsTlaWorkerContext.useParts();
  const runner = useRun();
  const [code, setCode] = useState(props.source.code);
  const [highlight, setHighlight] = useState<typeof getHighlightedLines>();
  const tokens = useMemo(
    () =>
      code === props.source.code
        ? props.source.lines
        : (highlight?.(code, "typescript") ??
          code.split("\n").map((content) => [{ content, style: NO_STYLE }])),
    [code, highlight, props.source],
  );
  return (
    <liveCheckContext.PartsContext
      value={{
        label: props.label,
        code,
        tokens,
        edit: (nextCode) => {
          setCode(nextCode);
          runner.stop();
          runner.reset();
          if (highlight === undefined) {
            void import("@/lib/highlighter").then((loaded) =>
              setHighlight(() => loaded.getHighlightedLines),
            );
          }
        },
        result: runner.isRunning ? undefined : runner.result,
        isRunning: runner.isRunning,
        isEdited: code !== props.source.code,
        run: () => runner.run({ typescript: { source: code, fileName: props.fileName } }),
      }}
    >
      <figure
        onPointerDown={worker.start}
        onFocus={worker.start}
        className="flex flex-col overflow-hidden rounded-[18px] bg-card shadow-raised"
      >
        {props.children}
      </figure>
    </liveCheckContext.PartsContext>
  );
};

const LiveCheckEditor = () => {
  const check = liveCheckContext.useParts();
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={scrollRef} className="max-h-96 overflow-auto p-4">
      <CodeEditor
        label={check.label}
        value={check.code}
        tokens={check.tokens}
        onChange={check.edit}
        marks={NO_MARKS}
        hoveredName={undefined}
        isHighlighted={false}
        focusedNames={NO_NAMES}
        colors={NO_COLORS}
        onHover={() => {}}
        scrollRef={scrollRef}
      />
    </div>
  );
};

interface RunProps {
  children: ReactNode;
}

const LiveCheckRun = (props: RunProps) => {
  const check = liveCheckContext.useParts();
  return (
    <div className="flex items-center gap-3 border-t px-4 py-2.5 text-sm text-faint">
      <Button variant="default" onClick={check.run} disabled={check.isRunning}>
        <RunIcon isRunning={check.isRunning} isDone={check.result !== undefined} />
        {check.isRunning ? "Checking" : check.result === undefined ? "Run" : "Run again"}
      </Button>
      <span className="min-w-0 text-pretty">{props.children}</span>
    </div>
  );
};

interface OutputProps {
  children: ReactNode;
}

const LiveCheckOutput = (props: OutputProps) => (
  <div aria-live="polite" className="flex flex-col gap-3 border-t px-4 py-3.5 text-sm">
    {props.children}
  </div>
);

const getTrace = (search: Search) =>
  search.states
    .map(
      (state, index) =>
        `State ${index + 1}: ${state.call === undefined ? "" : `${getCallName(state.call)}, `}${state.text}`,
    )
    .join("\n");

interface TraceProps {
  builtTrace: string;
}

const LiveCheckTrace = (props: TraceProps) => {
  const check = liveCheckContext.useParts();
  const result = check.result;
  return (
    <LiveCheckOutput>
      <pre className="overflow-x-auto font-mono text-[13px]/[1.7] text-foreground">
        {result === undefined
          ? check.isEdited
            ? check.isRunning
              ? "Checking every state…"
              : "Run it to check your change."
            : props.builtTrace
          : result.status === "failed" && result.search !== undefined
            ? `Error: ${result.title}.\n\n${getTrace(result.search)}`
            : [result.title, result.detail].filter(Boolean).join("\n\n")}
      </pre>
    </LiveCheckOutput>
  );
};

const getTestedIds = (search: Search, tests: string[][]) => {
  const firstId = search.checkedStates.find((state) => state.parentId === undefined)?.id;
  const testedIds = new Set<string>();
  if (firstId === undefined) return testedIds;
  for (const calls of tests) {
    let stateId = firstId;
    testedIds.add(stateId);
    for (const call of calls) {
      stateId =
        search.edges.find(
          (edge) =>
            edge.fromId === stateId &&
            edge.calls.some((edgeCall) => getCallName(edgeCall) === call),
        )?.toId ?? stateId;
      testedIds.add(stateId);
    }
  }
  return testedIds;
};

interface CoverageProps {
  tests: Source;
}

const LiveCheckCoverage = (props: CoverageProps) => {
  const check = liveCheckContext.useParts();
  const search = check.result?.search;
  const tests = useMemo(
    () =>
      props.tests.code
        .split(/^test\(/m)
        .slice(1)
        .map((test) => Array.from(test.matchAll(TEST_CALL), (match) => match[1])),
    [props.tests],
  );
  const testedIds = useMemo(
    () => (search === undefined ? new Set<string>() : getTestedIds(search, tests)),
    [search, tests],
  );
  const failingPath = useMemo(() => {
    if (search === undefined) return [];
    const statesById = new Map(search.checkedStates.map((state) => [state.id, state]));
    return getPath(
      statesById,
      search.checkedStates.find((state) => state.isFailing)?.id,
    ).toReversed();
  }, [search]);
  const failingIds = new Set(failingPath.map((state) => state.id));
  const hasTestedFailure = failingPath.some((state) => state.isFailing && testedIds.has(state.id));
  return (
    <>
      <code className="block overflow-x-auto border-t p-4 font-mono text-[13px]/[1.7] text-foreground">
        {props.tests.lines.map((tokens, index) => (
          <CodeLine key={index} tokens={tokens} isWrapped={false} className="w-max" />
        ))}
      </code>
      <LiveCheckOutput>
        {check.result === undefined || search === undefined ? (
          check.result === undefined ? (
            <p className="text-faint">
              {check.isRunning
                ? "Checking every state…"
                : "Run it to see which states the tests reach, and which the checker reaches."}
            </p>
          ) : (
            <Verdict result={check.result} />
          )
        ) : (
          <>
            <div aria-hidden className="flex flex-wrap gap-1">
              {search.checkedStates.map((state) => (
                <span
                  key={state.id}
                  className={cn(
                    "size-4 rounded-sm",
                    state.isFailing
                      ? "bg-destructive"
                      : failingIds.has(state.id) && !testedIds.has(state.id)
                        ? "bg-destructive/40"
                        : testedIds.has(state.id)
                          ? "bg-foreground"
                          : "bg-foreground/15",
                  )}
                />
              ))}
            </div>
            <p aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
              {DOT_LEGEND.map((entry) => (
                <span key={entry.label} className="flex items-center gap-1.5">
                  <span className={cn("size-2.5 rounded-xs", entry.className)} />
                  {entry.label}
                </span>
              ))}
            </p>
            <p className="text-pretty text-prose">
              The {tests.length.toLocaleString("en-US")} tests reach{" "}
              {testedIds.size.toLocaleString("en-US")} of the{" "}
              {search.checkedStates.length.toLocaleString("en-US")} states
              {hasTestedFailure ? ", and one of them breaks the rule." : ", and all of them pass."}
            </p>
            <Verdict result={check.result} />
            {failingPath.length > 0 && (
              <p className="font-mono text-[13px]/[1.7] text-foreground">
                {failingPath
                  .flatMap((state) => (state.call === undefined ? [] : [getCallName(state.call)]))
                  .join(" → ")}
                {" → "}
                {failingPath.at(-1)?.text}
              </p>
            )}
          </>
        )}
      </LiveCheckOutput>
    </>
  );
};

export const LiveCheck = {
  Root: LiveCheckRoot,
  Editor: LiveCheckEditor,
  Run: LiveCheckRun,
  Trace: LiveCheckTrace,
  Coverage: LiveCheckCoverage,
};
