import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { AgentSession } from "@/components/agent-session";
import { LINK_CLASS_NAME } from "@/components/ui/button-variants";
import { Spinner } from "@/components/ui/spinner";
import type { LiveItem, LiveSeverity, LiveState } from "@/lib/live";
import { createPartsContext } from "@/lib/utils";

const POLL_MS = 2000;
const OFFLINE_MS = 30_000;
const PIN_SLACK_PX = 48;
const OUTPUT_LINES = 8;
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

interface ItemProps {
  item: LiveItem;
}

const LiveItemLine = (props: ItemProps) => {
  if (props.item.kind !== "tool")
    return props.item.kind === "thought" ? (
      <p className="mt-2 flex gap-2 text-muted-foreground italic">
        <span aria-hidden className="shrink-0">
          ✻
        </span>
        <span className="min-w-0 whitespace-pre-wrap wrap-anywhere">{props.item.text}</span>
      </p>
    ) : (
      <AgentSession.Reply>
        <span className="whitespace-pre-wrap">{props.item.text}</span>
      </AgentSession.Reply>
    );
  const lines = props.item.output.trimEnd().split("\n");
  const hidden = lines.length - OUTPUT_LINES;
  return (
    <>
      <AgentSession.Tool
        name={props.item.tool.charAt(0).toUpperCase() + props.item.tool.slice(1)}
        input={props.item.input}
      />
      {props.item.output.trim() !== "" && (
        <AgentSession.Result>
          {hidden > 0 && <span className="block text-faint">{hidden} earlier lines</span>}
          <span className="whitespace-pre-wrap">{lines.slice(-OUTPUT_LINES).join("\n")}</span>
        </AgentSession.Result>
      )}
    </>
  );
};

const LiveTranscript = () => {
  const live = liveContext.useParts();
  const listRef = useRef<HTMLOListElement>(null);
  const isPinnedRef = useRef(true);
  const transcript = live.state?.transcript ?? [];
  const stepStartedAt = live.isOnline ? live.state?.stepStartedAt : undefined;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && isPinnedRef.current) list.scrollTop = list.scrollHeight;
  }, [transcript]);
  return (
    <div className="dark overflow-hidden rounded-xl bg-terminal text-left font-mono text-xs/5 text-foreground shadow-raised sm:text-[13px]/6">
      <div className="flex items-center gap-3 px-4 pt-4">
        <AgentSession.Mascot />
        <p className="min-w-0 text-muted-foreground">
          <span className="font-semibold text-foreground">OpenCode</span>
          <br />
          <span className="wrap-anywhere">~/{live.state?.project?.name ?? "bug-hunt"}</span>
        </p>
      </div>
      <ol
        ref={listRef}
        aria-label="Agent transcript"
        onScroll={(event) => {
          const list = event.currentTarget;
          isPinnedRef.current =
            list.scrollHeight - list.scrollTop - list.clientHeight < PIN_SLACK_PX;
        }}
        className="mt-1 h-[28rem] overflow-y-auto overscroll-contain px-4 pb-3"
      >
        {transcript.map((item, index) => (
          <li key={`${item.time} ${index}`}>
            <LiveItemLine item={item} />
          </li>
        ))}
        {transcript.length === 0 && (
          <li className="mt-2 text-muted-foreground">
            {live.isOnline ? "Starting the next project…" : "Waiting for the agent."}
          </li>
        )}
      </ol>
      <p className="flex items-center gap-2 border-t border-border px-4 py-2 text-muted-foreground">
        {stepStartedAt ? (
          <>
            <Spinner className="size-3.5 text-agent" />
            Thinking for <span className="tabular-nums">{getClock(stepStartedAt, live.now)}</span>
          </>
        ) : (
          <>
            <span aria-hidden>{">"}</span>
            {live.isOnline ? "Running tools" : "Idle"}
          </>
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
  Transcript: LiveTranscript,
  Projects: LiveProjects,
  Bugs: LiveBugs,
};
