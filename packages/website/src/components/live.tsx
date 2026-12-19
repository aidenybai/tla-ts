import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { IconChevronSm } from "@pierre/icons";
import { LINK_CLASS_NAME } from "@/components/ui/button-variants";
import { Spinner } from "@/components/ui/spinner";
import type { LiveSeverity, LiveState, LiveTool } from "@/lib/live";
import {
  getThinkingLabel,
  getToolLabel,
  getTrajectory,
  getWorkLabel,
  type StepLabel,
  type TrajectoryEntry,
} from "@/lib/trajectory";
import { createPartsContext } from "@/lib/utils";

const POLL_MS = 2000;
const OFFLINE_MS = 30_000;
const PIN_SLACK_PX = 48;
const BUG_TIME_FORMAT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const SEVERITY_CLASS_NAMES: Record<LiveSeverity, string> = {
  high: "text-destructive",
  medium: "text-agent",
  low: "text-faint",
};

interface LiveContext {
  state: LiveState | null | undefined;
  now: number;
  isOnline: boolean;
}

const liveContext = createPartsContext<LiveContext>("Live.Root");

const getClock = (startedAt: string, now: number) => {
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  const minutes = Math.floor(seconds / 60);
  const clock = `${minutes % 60}:${String(seconds % 60).padStart(2, "0")}`;
  return minutes < 60 ? clock : `${Math.floor(minutes / 60)}:${clock.padStart(5, "0")}`;
};

interface RootProps {
  children: ReactNode;
}

const LiveRoot = (props: RootProps) => {
  const [state, setState] = useState<LiveState | null>();
  const [now, setNow] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const response = await fetch("/api/live", { cache: "no-store", signal: controller.signal });
      if (response.ok) setState(await response.json());
    };
    const poll = () => void load().catch(() => undefined);
    const tick = () => setNow(Date.now());
    poll();
    tick();
    const polling = setInterval(poll, POLL_MS);
    const ticking = setInterval(tick, 1000);
    return () => {
      controller.abort();
      clearInterval(polling);
      clearInterval(ticking);
    };
  }, []);
  const isOnline =
    state !== undefined && state !== null && now - Date.parse(state.receivedAt) < OFFLINE_MS;
  return (
    <liveContext.PartsContext value={{ state, now, isOnline }}>
      {props.children}
    </liveContext.PartsContext>
  );
};

const LiveStatus = () => {
  const live = liveContext.useParts();
  const project = live.state?.project;
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-faint">
      <span className="flex items-center gap-2 text-foreground">
        <span
          aria-hidden
          className={cn(
            "size-2 rounded-full",
            live.isOnline ? "animate-pulse bg-destructive motion-reduce:animate-none" : "bg-input",
          )}
        />
        {live.state === undefined ? "Connecting" : live.isOnline ? "Live" : "Offline"}
      </span>
      {live.isOnline && project && (
        <>
          <span>
            Project {project.index + 1} of {project.total}
          </span>
          <span className="tabular-nums">{getClock(project.startedAt, live.now)}</span>
        </>
      )}
      {live.state === null && <span>The hunt isn’t running right now.</span>}
    </p>
  );
};

interface ProjectBugCountProps {
  name: string;
}

const LiveProjectBugCount = (props: ProjectBugCountProps) => {
  const count =
    liveContext.useParts().state?.bugs.filter((bug) => bug.project === props.name).length ?? 0;
  return (
    <span className="text-sm text-faint">
      {count} {count === 1 ? "bug" : "bugs"} in this project
    </span>
  );
};

const LiveCount = () => {
  const live = liveContext.useParts();
  const project = live.state?.project;
  return (
    <div className="grid grid-cols-2 gap-6 border-y py-6">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-faint">Bugs found</span>
        <span className="font-serif text-6xl/none text-foreground tabular-nums">
          {live.state?.bugs.length ?? 0}
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm text-faint">Hunting</span>
        {project ? (
          <a
            href={project.repository}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              LINK_CLASS_NAME,
              "self-start rounded-xs font-serif text-2xl wrap-anywhere",
            )}
          >
            {project.name}
          </a>
        ) : (
          <span className="font-serif text-2xl text-faint">Nothing yet</span>
        )}
        {project && <LiveProjectBugCount name={project.name} />}
      </div>
    </div>
  );
};

interface TextProps {
  text: string;
}

const LiveText = (props: TextProps) =>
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
  isDefaultOpen: boolean;
  children: ReactNode;
}

const LiveFold = (props: FoldProps) => {
  const [isToggledOpen, setToggledOpen] = useState<boolean>();
  const isOpen = isToggledOpen ?? props.isDefaultOpen;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setToggledOpen(!isOpen)}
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
  tool: LiveTool;
}

const LiveToolCard = (props: ToolProps) => (
  <div className="max-h-52 overflow-auto rounded-lg border bg-card px-2.5 py-1.5 font-mono text-xs/5 whitespace-pre-wrap wrap-anywhere">
    <p className="text-foreground">
      {props.tool.tool === "shell" && <span className="text-faint">$ </span>}
      {props.tool.input}
    </p>
    {props.tool.output !== "" && <p className="text-muted-foreground">{props.tool.output}</p>}
  </div>
);

interface EntryProps {
  entry: TrajectoryEntry;
  isLatest: boolean;
}

const LiveEntry = (props: EntryProps) => {
  if (props.entry.kind === "message")
    return (
      <p className="whitespace-pre-wrap text-foreground wrap-anywhere">
        <LiveText text={props.entry.message.text} />
      </p>
    );
  if (props.entry.kind === "thinking")
    return (
      <LiveFold label={getThinkingLabel(props.entry.thoughts)} isDefaultOpen={props.isLatest}>
        {props.entry.thoughts.map((thought, index) => (
          <p
            key={`${thought.time} ${index}`}
            className="whitespace-pre-wrap text-faint wrap-anywhere"
          >
            <LiveText text={thought.text} />
          </p>
        ))}
      </LiveFold>
    );
  const tools = props.entry.tools;
  return (
    <LiveFold label={getWorkLabel(tools)} isDefaultOpen={props.isLatest}>
      {tools.length === 1 ? (
        <LiveToolCard tool={tools[0]} />
      ) : (
        <ol className="flex flex-col gap-1">
          {tools.map((tool, index) => (
            <li key={`${tool.time} ${index}`} className="min-w-0">
              <LiveFold label={getToolLabel(tool)} isDefaultOpen={false}>
                <LiveToolCard tool={tool} />
              </LiveFold>
            </li>
          ))}
        </ol>
      )}
    </LiveFold>
  );
};

const LiveTrajectory = () => {
  const live = liveContext.useParts();
  const listRef = useRef<HTMLOListElement>(null);
  const isPinnedRef = useRef(true);
  const transcript = live.state?.transcript ?? [];
  const entries = getTrajectory(transcript);
  const stepStartedAt = live.isOnline ? live.state?.stepStartedAt : undefined;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && isPinnedRef.current) list.scrollTop = list.scrollHeight;
  }, [transcript]);
  return (
    <div className="overflow-hidden rounded-[0.875rem] border text-sm">
      <ol
        ref={listRef}
        aria-label="Agent trajectory"
        onScroll={(event) => {
          const list = event.currentTarget;
          isPinnedRef.current =
            list.scrollHeight - list.scrollTop - list.clientHeight < PIN_SLACK_PX;
        }}
        className="flex h-[28rem] flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-3"
      >
        {entries.map((entry, index) => (
          <li key={entry.key} className="min-w-0">
            <LiveEntry entry={entry} isLatest={index === entries.length - 1} />
          </li>
        ))}
        {entries.length === 0 && (
          <li className="text-muted-foreground">
            {live.isOnline ? "Starting the next project…" : "Waiting for the agent."}
          </li>
        )}
      </ol>
      <p className="flex items-center gap-2 border-t px-4 py-2 text-faint">
        {stepStartedAt ? (
          <>
            <Spinner className="size-3.5 text-agent" />
            <span>
              Working for <span className="tabular-nums">{getClock(stepStartedAt, live.now)}</span>
            </span>
          </>
        ) : live.isOnline ? (
          "Waiting"
        ) : (
          "Idle"
        )}
      </p>
    </div>
  );
};

const LiveProjects = () => {
  const live = liveContext.useParts();
  const counts = new Map<string, number>();
  for (const bug of live.state?.bugs ?? [])
    counts.set(bug.project, (counts.get(bug.project) ?? 0) + 1);
  const ranked = [...counts].sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
  );
  const most = ranked[0]?.[1] ?? 1;
  if (ranked.length === 0) return <p className="text-muted-foreground">No bugs yet.</p>;
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {ranked.map((entry) => (
        <li
          key={entry[0]}
          className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_2rem] items-center gap-3"
        >
          <span className="truncate text-foreground">{entry[0]}</span>
          <span
            aria-hidden
            style={{ width: `${(entry[1] / most) * 100}%` }}
            className="h-1.5 rounded-full bg-agent"
          />
          <span className="text-right text-faint tabular-nums">{entry[1]}</span>
        </li>
      ))}
    </ul>
  );
};

const LiveBugs = () => {
  const live = liveContext.useParts();
  const bugs = live.state?.bugs ?? [];
  if (bugs.length === 0) return <p className="text-muted-foreground">No bugs yet.</p>;
  return (
    <ul className="overflow-hidden rounded-[0.875rem] border font-sans text-sm">
      {bugs.toReversed().map((bug) => (
        <li
          key={`${bug.project} ${bug.location}`}
          className="flex flex-col gap-1 border-b px-4 py-3 wrap-anywhere last:border-b-0"
        >
          <div className="flex items-center justify-between gap-4">
            <span className="min-w-0 truncate font-medium text-foreground">{bug.project}</span>
            <span
              className={cn("shrink-0 font-mono text-xs/5", SEVERITY_CLASS_NAMES[bug.severity])}
            >
              {bug.severity}
            </span>
          </div>
          <p className="text-pretty text-foreground">{bug.title}</p>
          <p className="font-mono text-xs/5 text-faint">
            {bug.location} · {BUG_TIME_FORMAT.format(new Date(bug.time))}
          </p>
          <p className="font-mono text-xs/5 whitespace-pre-wrap text-muted-foreground">
            {bug.evidence}
          </p>
        </li>
      ))}
    </ul>
  );
};

export const Live = {
  Root: LiveRoot,
  Status: LiveStatus,
  Count: LiveCount,
  Trajectory: LiveTrajectory,
  Projects: LiveProjects,
  Bugs: LiveBugs,
};
