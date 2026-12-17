import { Children, type ReactNode } from "react";

const LINE_GAP_MS = 400;
const MASCOT_ROWS = [".#######.", ".# ### #.", "#########", ".#######.", ".#.#.#.#."];
const MASCOT_PIXELS = MASCOT_ROWS.flatMap((row, top) =>
  [...row].flatMap((pixel, left) => (pixel === "#" ? [{ left, top }] : [])),
);

interface RootProps {
  title: string;
  directory: string;
  /** The lines of the session, which appear one after another once a tour panel has opened. */
  children: ReactNode;
}

const AgentSessionRoot = (props: RootProps) => (
  <div className="dark w-full overflow-hidden rounded-xl bg-terminal p-4 text-left font-mono text-xs/5 shadow-raised sm:text-[13px]/6">
    <div className="flex items-center gap-3">
      <svg aria-hidden viewBox="0 0 9 5" shapeRendering="crispEdges" className="h-8 fill-agent">
        {MASCOT_PIXELS.map((pixel) => (
          <rect
            key={`${pixel.left} ${pixel.top}`}
            x={pixel.left}
            y={pixel.top}
            width={1}
            height={1}
          />
        ))}
      </svg>
      <p className="text-muted-foreground">
        <span className="font-semibold text-foreground">{props.title}</span>
        <br />
        {props.directory}
      </p>
    </div>
    <ol className="mt-3 flex flex-col">
      {Children.map(props.children, (line, index) => (
        <li
          style={{ transitionDelay: `${index * LINE_GAP_MS}ms` }}
          className="opacity-0 transition-opacity duration-200 ease-out group-data-settled/panel:opacity-100 motion-reduce:transition-none"
        >
          {line}
        </li>
      ))}
    </ol>
    <div className="mt-4 flex gap-2 border-y border-border py-1 text-muted-foreground">
      <span aria-hidden>{">"}</span>
      <span aria-hidden className="h-[1.2em] w-[0.6em] self-center bg-muted-foreground/60" />
    </div>
    <p className="mt-1 text-muted-foreground">? for shortcuts</p>
  </div>
);

interface LineProps {
  children: ReactNode;
}

const AgentSessionPrompt = (props: LineProps) => (
  <p className="-mx-2 mb-2 flex gap-2 rounded-sm bg-muted px-2 text-foreground">
    <span aria-hidden className="shrink-0 text-muted-foreground">
      {">"}
    </span>
    <span className="min-w-0 text-pretty">{props.children}</span>
  </p>
);

interface ToolProps {
  name: string;
  input: string;
}

const AgentSessionTool = (props: ToolProps) => (
  <p className="mt-2 flex gap-2 text-foreground">
    <span aria-hidden className="shrink-0 text-success">
      ⏺
    </span>
    <span className="min-w-0 text-pretty">
      <span className="font-semibold">{props.name}</span>({props.input})
    </span>
  </p>
);

const AgentSessionResult = (props: LineProps) => (
  <p className="flex gap-2 pl-4 text-muted-foreground">
    <span aria-hidden className="shrink-0">
      ⎿
    </span>
    <span className="min-w-0 text-pretty">{props.children}</span>
  </p>
);

interface ChangeProps {
  line: number;
  removed: string;
  added: string;
}

const AgentSessionChange = (props: ChangeProps) => (
  <div className="ml-8 text-foreground">
    <p className="flex gap-2 bg-destructive/15 px-2">
      <span className="shrink-0 text-muted-foreground">{props.line} -</span>
      <span className="min-w-0 text-pretty">{props.removed}</span>
    </p>
    <p className="flex gap-2 bg-success/15 px-2">
      <span className="shrink-0 text-muted-foreground">{props.line} +</span>
      <span className="min-w-0 text-pretty">{props.added}</span>
    </p>
  </div>
);

const AgentSessionReply = (props: LineProps) => (
  <p className="mt-2 flex gap-2 text-foreground">
    <span aria-hidden className="shrink-0">
      ⏺
    </span>
    <span className="min-w-0 text-pretty">{props.children}</span>
  </p>
);

export const MazeFixSession = () => (
  <AgentSessionRoot title="Claude Code" directory="~/maze">
    <AgentSessionPrompt>fix the bug TLA-ts found</AgentSessionPrompt>
    <AgentSessionTool name="Bash" input="npx tla maze.ts" />
    <AgentSessionResult>Invariant heartIsSafe is violated.</AgentSessionResult>
    <AgentSessionTool name="Update" input="maze.ts" />
    <AgentSessionResult>Updated maze.ts with 1 addition and 1 removal</AgentSessionResult>
    <AgentSessionChange
      line={3}
      removed={'".......", "..#.#..", "..#o#..",'}
      added={'".......", "..###..", "..#o#..",'}
    />
    <AgentSessionTool name="Bash" input="npx tla maze.ts" />
    <AgentSessionResult>Model checking completed. No error has been found.</AgentSessionResult>
    <AgentSessionReply>
      I closed the gap in the wall. The heart is safe in every state.
    </AgentSessionReply>
  </AgentSessionRoot>
);
