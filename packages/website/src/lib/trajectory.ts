import type { LiveItem, LiveMessage, LiveThought, LiveTool } from "@/lib/live";

interface TrajectoryThinking {
  kind: "thinking";
  key: string;
  thoughts: LiveThought[];
}

interface TrajectoryWork {
  kind: "work";
  key: string;
  tools: LiveTool[];
}

interface TrajectoryMessage {
  kind: "message";
  key: string;
  message: LiveMessage;
}

export type TrajectoryEntry = TrajectoryThinking | TrajectoryWork | TrajectoryMessage;

export interface StepLabel {
  action: string;
  details: string;
}

const EDIT_TOOLS = new Set(["edit", "write"]);
const SEARCH_TOOLS = new Set(["grep", "glob", "list"]);

const getBaseName = (path: string) => path.split("/").at(-1) ?? path;

const getCommandLine = (command: string) =>
  (command.split("\n")[0] ?? "").replace(/^\s*cd\s+\S+\s*&&\s*/, "").trim();

const getCount = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

export const getTrajectory = (items: LiveItem[]) => {
  const entries: TrajectoryEntry[] = [];
  const timeCounts = new Map<string, number>();
  for (const item of items) {
    const count = timeCounts.get(item.time) ?? 0;
    timeCounts.set(item.time, count + 1);
    const key = `${item.time} ${count}`;
    const last = entries.at(-1);
    if (item.kind === "message") entries.push({ kind: "message", key, message: item });
    else if (item.kind === "thought" && last?.kind === "thinking") last.thoughts.push(item);
    else if (item.kind === "thought") entries.push({ kind: "thinking", key, thoughts: [item] });
    else if (last?.kind === "work") last.tools.push(item);
    else entries.push({ kind: "work", key, tools: [item] });
  }
  return entries;
};

export const getThinkingLabel = (thoughts: LiveThought[]): StepLabel => {
  const seconds = Math.round(
    thoughts.reduce((total, thought) => total + thought.durationMs, 0) / 1000,
  );
  return {
    action: "Thought",
    details:
      seconds === 0
        ? "briefly"
        : seconds < 60
          ? `for ${seconds}s`
          : `for ${Math.floor(seconds / 60)}m ${seconds % 60}s`,
  };
};

export const getToolLabel = (tool: LiveTool): StepLabel => {
  if (tool.tool === "read") return { action: "Read", details: getBaseName(tool.input) };
  if (tool.tool === "edit") return { action: "Edited", details: getBaseName(tool.input) };
  if (tool.tool === "write") return { action: "Created", details: getBaseName(tool.input) };
  if (tool.tool === "shell") return { action: "Ran", details: getCommandLine(tool.input) };
  if (tool.tool === "grep") return { action: "Searched", details: tool.input };
  if (SEARCH_TOOLS.has(tool.tool)) return { action: "Listed", details: tool.input };
  return { action: "Used", details: tool.tool };
};

export const getWorkLabel = (tools: LiveTool[]): StepLabel => {
  if (tools.length === 1) return getToolLabel(tools[0]);
  const edited = new Set(
    tools.filter((tool) => EDIT_TOOLS.has(tool.tool)).map((tool) => getBaseName(tool.input)),
  );
  const read = new Set(tools.filter((tool) => tool.tool === "read").map((tool) => tool.input));
  const searches = tools.filter((tool) => SEARCH_TOOLS.has(tool.tool)).length;
  const commands = tools.filter((tool) => tool.tool === "shell").length;
  const others = tools.filter(
    (tool) =>
      !EDIT_TOOLS.has(tool.tool) &&
      !SEARCH_TOOLS.has(tool.tool) &&
      tool.tool !== "read" &&
      tool.tool !== "shell",
  ).length;
  const parts = [
    {
      action: "Edited",
      verb: "",
      count: edited.size,
      text: edited.size === 1 ? [...edited][0] : getCount(edited.size, "file", "files"),
    },
    {
      action: "Explored",
      verb: "read",
      count: read.size,
      text: getCount(read.size, "file", "files"),
    },
    {
      action: "Explored",
      verb: "ran",
      count: searches,
      text: getCount(searches, "search", "searches"),
    },
    {
      action: "Ran",
      verb: "ran",
      count: commands,
      text: getCount(commands, "command", "commands"),
    },
    { action: "Used", verb: "used", count: others, text: getCount(others, "tool", "tools") },
  ].filter((part) => part.count > 0);
  const action = parts[0].action;
  return {
    action,
    details: parts
      .map((part) => (part.action === action ? part.text : `${part.verb} ${part.text}`))
      .join(", "),
  };
};
