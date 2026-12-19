import { IconChevronSm } from "@pierre/icons";
import { cn } from "cn";
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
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
import { createPartsContext } from "@/lib/utils";

type TrajectoryLoad =
  | { kind: "loading" }
  | { kind: "loaded"; trajectory: AtifTrajectory }
  | { kind: "failed" };

interface TrajectoryContext {
  url: string;
  load: TrajectoryLoad;
}

const trajectoryContext = createPartsContext<TrajectoryContext>("Trajectory.Root");

interface RootProps {
  id: string;
  children: ReactNode;
}

const TrajectoryRoot = (props: RootProps) => {
  const url = `/trajectories/${props.id}.json`;
  const [load, setLoad] = useState<TrajectoryLoad>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then((response) => response.json())
      .then((value: unknown) =>
        setLoad(
          isAtifTrajectory(value) ? { kind: "loaded", trajectory: value } : { kind: "failed" },
        ),
      )
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ kind: "failed" });
      });
    return () => controller.abort();
  }, [url]);
  return (
    <trajectoryContext.PartsContext value={{ url, load }}>
      {props.children}
    </trajectoryContext.PartsContext>
  );
};

const TrajectorySummary = () => {
  const context = trajectoryContext.useParts();
  if (context.load.kind !== "loaded") return null;
  const trajectory = context.load.trajectory;
  const otherCount = trajectory.extra.bugs.length - 1;
  return (
    <p className="text-muted-foreground">
      A Claude Code agent on <code>{trajectory.agent.model_name}</code> found this bug in a hunt of{" "}
      {trajectory.steps.length} steps.
      {otherCount > 0 &&
        ` The same hunt found ${otherCount} other listed ${otherCount === 1 ? "bug" : "bugs"}.`}{" "}
      It also holds leads that review dropped. Open a row to see the command and its output, or
      download the <Link href={context.url}>trajectory as ATIF</Link>.
    </p>
  );
};

interface TextProps {
  text: string;
}

const TrajectoryText = (props: TextProps) =>
  props.text.split("`").map((part, index) =>
    index % 2 === 0 || part === "" ? (
      part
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
        className="group flex max-w-full min-w-0 cursor-pointer items-center gap-1 self-start rounded-xs text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint"
      >
        <span className="shrink-0 text-muted-foreground group-hover:text-foreground">
          {props.label.action}
        </span>
        <span className="min-w-0 truncate text-muted-foreground/60 group-hover:text-muted-foreground">
          {props.label.details}
        </span>
        <IconChevronSm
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
          "whitespace-pre-wrap wrap-anywhere text-foreground",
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
        <ol className="flex flex-col gap-1">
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
  if (context.load.kind === "failed")
    return <p className="text-muted-foreground">The trajectory didn’t load.</p>;
  if (context.load.kind === "loading")
    return (
      <p className="flex items-center gap-2 text-faint">
        <Spinner className="size-3.5" />
        Loading the trajectory
      </p>
    );
  return (
    <ol className="flex max-h-[40rem] flex-col gap-3 overflow-y-auto overscroll-contain rounded-[0.875rem] border px-4 py-3 text-sm">
      {getTrajectory(context.load.trajectory).map((entry) => (
        <li key={entry.key} className="min-w-0">
          <TrajectoryEntryRow entry={entry} />
        </li>
      ))}
    </ol>
  );
};

export const Trajectory = {
  Root: TrajectoryRoot,
  Summary: TrajectorySummary,
  Steps: TrajectorySteps,
};
