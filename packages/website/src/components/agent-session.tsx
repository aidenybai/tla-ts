import { cn } from "cn";

const LINE_GAP_MS = 450;
const LINES = [
  { kind: "prompt", text: "fix the bug tla-ts found" },
  { kind: "tool", text: "Bash(tla check maze.ts)" },
  { kind: "result", text: "Invariant heartIsSafe is violated." },
  { kind: "tool", text: "Update(maze.ts)" },
  { kind: "removed", text: '".......", "..#.#..", "..#o#..",' },
  { kind: "added", text: '".......", "..###..", "..#o#..",' },
  { kind: "tool", text: "Bash(tla check maze.ts)" },
  { kind: "result", text: "Model checking completed. No error has been found." },
  { kind: "reply", text: "I closed the gap in the wall. The heart is safe in every state." },
] as const;
const MARKS = {
  prompt: ">",
  tool: "⏺",
  result: "⎿",
  removed: "-",
  added: "+",
  reply: "⏺",
};

export const AgentSession = () => (
  <div className="w-full max-w-lg overflow-hidden rounded-xl bg-background text-left font-mono text-xs/5 shadow-raised sm:text-sm/6">
    <p className="border-b border-border px-4 py-2 text-muted-foreground">Claude Code</p>
    <ol className="flex flex-col px-4 py-3">
      {LINES.map((line, index) => (
        <li
          key={index}
          style={{ transitionDelay: `${index * LINE_GAP_MS}ms` }}
          className={cn(
            "flex gap-2 transition-opacity duration-200 ease-out motion-reduce:transition-none starting:opacity-0",
            line.kind === "prompt" && "mb-2 text-foreground",
            line.kind === "tool" && "mt-1 text-foreground",
            line.kind === "result" && "pl-4 text-muted-foreground",
            line.kind === "removed" && "pl-4 text-destructive",
            line.kind === "added" && "pl-4 text-success",
            line.kind === "reply" && "mt-2 text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "shrink-0",
              line.kind === "prompt" && "text-muted-foreground",
              line.kind === "reply" && "text-success",
            )}
          >
            {MARKS[line.kind]}
          </span>
          <span className="min-w-0 text-pretty">{line.text}</span>
        </li>
      ))}
    </ol>
  </div>
);
