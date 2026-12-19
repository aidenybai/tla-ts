import { IconChevronSm } from "@pierre/icons";
import { cn } from "cn";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import { useInView } from "@/hooks/use-in-view";
import { type AtifTrajectory, isAtifTrajectory } from "@/lib/atif";
import {
  getToolInput,
  getToolLabel,
  getTrajectory,
  getWorkLabel,
  type StepLabel,
  type TrajectoryEntry,
  type TrajectoryTool,
} from "@/lib/trajectory";
import type { BugTrajectory } from "@/lib/site-data";
import { createPartsContext } from "@/lib/utils";

type TrajectoryLoad =
  | { kind: "loading" }
  | { kind: "loaded"; trajectory: AtifTrajectory }
  | { kind: "failed" };

interface TrajectoryContext {
  trajectory: BugTrajectory;
  url: string;
  load: TrajectoryLoad;
  stepsRef: RefObject<HTMLDivElement | null>;
  retry: () => void;
}

const AGENT_NAMES = new Map([
  ["claude-code", "Claude Code"],
  ["codex", "Codex"],
  ["opencode", "opencode"],
]);

const trajectoryContext = createPartsContext<TrajectoryContext>("Trajectory.Root");

interface RootProps {
  trajectory: BugTrajectory;
  children: ReactNode;
}

const TrajectoryRoot = (props: RootProps) => {
  const url = `/trajectories/${props.trajectory.id}.json`;
  const [load, setLoad] = useState<TrajectoryLoad>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const stepsRef = useRef<HTMLDivElement>(null);
  const isNear = useInView(stepsRef, { amount: 0, isOnce: true, margin: "100% 0px" });
  useEffect(() => {
    if (!isNear) return;
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : undefined))
      .then((value: unknown) =>
        setLoad(
          isAtifTrajectory(value) ? { kind: "loaded", trajectory: value } : { kind: "failed" },
        ),
      )
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ kind: "failed" });
      });
    return () => controller.abort();
  }, [url, isNear, attempt]);
  return (
    <trajectoryContext.PartsContext
      value={{
        trajectory: props.trajectory,
        url,
        load,
        stepsRef,
        retry: () => {
          setLoad({ kind: "loading" });
          setAttempt(attempt + 1);
        },
      }}
    >
      {props.children}
    </trajectoryContext.PartsContext>
  );
};

const TrajectorySummary = () => {
  const context = trajectoryContext.useParts();
  const stepCount = context.trajectory.stepCount;
  return (
    <p className="text-muted-foreground">
      {AGENT_NAMES.get(context.trajectory.agent) ?? context.trajectory.agent} found it in{" "}
      {stepCount} {stepCount === 1 ? "step" : "steps"}.{" "}
      <Link href={context.url}>Download as ATIF</Link>.
    </p>
  );
};

interface TextProps {
  text: string;
}

const TrajectoryProse = (props: TextProps) =>
  props.text
    .replace(/^#{1,6} +(.+)$/gm, "**$1**")
    .split(/\*\*([^*\n]+)\*\*/)
    .map((part, index) =>
      index % 2 === 0 ? (
        part
      ) : (
        <strong key={index} className="font-medium">
          {part}
        </strong>
      ),
    );

const TrajectoryText = (props: TextProps) =>
  props.text.split("`").map((part, index) =>
    index % 2 === 0 || part === "" ? (
      <TrajectoryProse key={index} text={part} />
    ) : (
      <code key={index} className="rounded-sm bg-muted px-1 font-mono text-[0.9em]">
        {part}
      </code>
    ),
  );

interface FoldProps {
  label: StepLabel;
  children: ReactNode;
}

const TrajectoryFold = (props: FoldProps) => {
  const [isOpen, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className="group flex max-w-full min-w-0 cursor-pointer items-center gap-1 self-start rounded-xs text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint pointer-coarse:py-3"
      >
        <span className="shrink-0 text-foreground">{props.label.action}</span>
        <span className="min-w-0 truncate text-muted-foreground group-hover:text-foreground">
          {props.label.details}
        </span>
        <IconChevronSm
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-faint transition-[rotate,opacity] duration-200 ease-out motion-reduce:transition-none",
            isOpen
              ? "opacity-100"
              : "-rotate-90 opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100",
          )}
        />
      </button>
      {isOpen && props.children}
    </div>
  );
};

interface ToolProps {
  tool: TrajectoryTool;
}

const TrajectoryToolCard = (props: ToolProps) => (
  <div className="max-h-64 overflow-auto rounded-lg border bg-card px-2.5 py-1.5 font-mono text-xs/5 whitespace-pre-wrap wrap-anywhere">
    <p className="text-foreground">{getToolInput(props.tool.call)}</p>
    {props.tool.output !== "" && <p className="text-muted-foreground">{props.tool.output}</p>}
  </div>
);

interface EntryProps {
  entry: TrajectoryEntry;
}

const TrajectoryEntryRow = (props: EntryProps) => {
  if (props.entry.kind === "message")
    return (
      <p
        className={cn(
          "whitespace-pre-wrap wrap-anywhere text-foreground pointer-coarse:my-1.5",
          props.entry.source === "user" && "rounded-lg bg-muted px-3 py-2",
        )}
      >
        <TrajectoryText text={props.entry.text} />
      </p>
    );
  if (props.entry.kind === "report")
    return (
      <TrajectoryFold
        label={{
          action: "Reported",
          details: props.entry.text.split("\n")[0].replace(/^#+\s*/, ""),
        }}
      >
        <p className="whitespace-pre-wrap text-foreground wrap-anywhere">
          <TrajectoryText text={props.entry.text} />
        </p>
      </TrajectoryFold>
    );
  const tools = props.entry.tools;
  return (
    <TrajectoryFold label={getWorkLabel(tools)}>
      {tools.length === 1 ? (
        <TrajectoryToolCard tool={tools[0]} />
      ) : (
        <ol className="flex flex-col gap-1 pointer-coarse:gap-0">
          {tools.map((tool) => (
            <li key={tool.call.tool_call_id} className="min-w-0">
              <TrajectoryFold label={getToolLabel(tool.call)}>
                <TrajectoryToolCard tool={tool} />
              </TrajectoryFold>
            </li>
          ))}
        </ol>
      )}
    </TrajectoryFold>
  );
};

const TrajectorySteps = () => {
  const context = trajectoryContext.useParts();
  return (
    <div
      ref={context.stepsRef}
      className="h-[40rem] overflow-hidden rounded-[0.875rem] border text-sm"
    >
      {context.load.kind === "failed" ? (
        <div className="flex flex-col items-start gap-3 px-4 py-3">
          <p className="text-muted-foreground">The trajectory didn’t load.</p>
          <Button onClick={context.retry}>Try again</Button>
        </div>
      ) : context.load.kind === "loading" ? (
        <p className="flex animate-chip-in items-center gap-2 px-4 py-3 text-faint [animation-delay:400ms]">
          <Spinner className="size-3.5" />
          Loading the trajectory
        </p>
      ) : (
        <ol className="flex h-full flex-col gap-3 overflow-y-auto px-4 py-3 pointer-coarse:gap-0">
          {getTrajectory(context.load.trajectory).map((entry) => (
            <li key={entry.key} className="min-w-0">
              <TrajectoryEntryRow entry={entry} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

export const Trajectory = {
  Root: TrajectoryRoot,
  Summary: TrajectorySummary,
  Steps: TrajectorySteps,
};
