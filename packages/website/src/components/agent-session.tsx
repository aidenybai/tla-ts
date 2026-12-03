import { cn } from "cn";

const LINE_GAP_MS = 400;
const MASCOT = [".#######.", ".# ### #.", "#########", ".#######.", ".#.#.#.#."];
const LINES = [
  { kind: "prompt", text: "fix the bug tla-ts found" },
  { kind: "tool", name: "Bash", text: "tla check maze.ts" },
  { kind: "result", text: "Invariant heartIsSafe is violated." },
  { kind: "tool", name: "Update", text: "maze.ts" },
  { kind: "result", text: "Updated maze.ts with 1 addition and 1 removal" },
  { kind: "removed", text: '".......", "..#.#..", "..#o#..",' },
  { kind: "added", text: '".......", "..###..", "..#o#..",' },
  { kind: "tool", name: "Bash", text: "tla check maze.ts" },
  { kind: "result", text: "Model checking completed. No error has been found." },
  { kind: "reply", text: "I closed the gap in the wall. The heart is safe in every state." },
] as const;

export const AgentSession = () => (
  <div className="w-full overflow-hidden rounded-xl bg-background p-4 text-left font-mono text-xs/5 shadow-raised sm:text-sm/6">
    <div className="flex items-center gap-3">
      <svg aria-hidden viewBox="0 0 9 5" shapeRendering="crispEdges" className="h-8 fill-agent">
        {MASCOT.flatMap((row, y) =>
          [...row].map(
            (pixel, x) =>
              pixel === "#" && <rect key={`${x} ${y}`} x={x} y={y} width={1} height={1} />,
          ),
        )}
      </svg>
      <p className="text-muted-foreground">
        <span className="font-semibold text-foreground">Claude Code</span>
        <br />
        ~/maze
      </p>
    </div>
    <ol className="mt-3 flex flex-col">
      {LINES.map((line, index) => (
        <li
          key={index}
          style={{ transitionDelay: `${index * LINE_GAP_MS}ms` }}
          className={cn(
            "flex gap-2 opacity-0 transition-opacity duration-200 ease-out group-data-settled/panel:opacity-100 motion-reduce:transition-none",
            line.kind === "prompt" && "-mx-2 mb-2 rounded-sm bg-muted px-2 text-foreground",
            (line.kind === "tool" || line.kind === "reply") && "mt-2 text-foreground",
            line.kind === "result" && "pl-4 text-muted-foreground",
            line.kind === "removed" && "ml-8 bg-destructive/15 px-2 text-foreground",
            line.kind === "added" && "ml-8 bg-success/15 px-2 text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "shrink-0",
              line.kind === "prompt" && "text-muted-foreground",
              line.kind === "tool" && "text-success",
              (line.kind === "removed" || line.kind === "added") && "text-muted-foreground",
            )}
          >
            {line.kind === "prompt" && ">"}
            {(line.kind === "tool" || line.kind === "reply") && "⏺"}
            {line.kind === "result" && "⎿"}
            {line.kind === "removed" && "3 -"}
            {line.kind === "added" && "3 +"}
          </span>
          <span className="min-w-0 text-pretty">
            {line.kind === "tool" ? (
              <>
                <span className="font-semibold">{line.name}</span>({line.text})
              </>
            ) : (
              line.text
            )}
          </span>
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
