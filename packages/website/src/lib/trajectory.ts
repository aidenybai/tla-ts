import type { AtifStep, AtifToolCall, AtifTrajectory } from "@/lib/atif";

export interface TrajectoryTool {
  call: AtifToolCall;
  output: string;
}

interface TrajectoryWork {
  kind: "work";
  key: string;
  tools: TrajectoryTool[];
}

interface TrajectoryMessage {
  kind: "message";
  key: string;
  source: AtifStep["source"];
  text: string;
}

interface TrajectoryReport {
  kind: "report";
  key: string;
  text: string;
}

export type TrajectoryEntry = TrajectoryWork | TrajectoryMessage | TrajectoryReport;

export interface StepLabel {
  action: string;
  details: string;
}

const REPORT_TOOL = "SubagentHandback";
const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
const SEARCH_TOOLS = new Set(["Grep", "Glob"]);
const WEB_TOOLS = new Set(["WebFetch", "WebSearch"]);

const getArgument = (call: AtifToolCall, name: string) => {
  const value = call.arguments[name];
  return typeof value === "string" ? value : "";
};

const getBaseName = (path: string) => path.split("/").at(-1) ?? path;

const getCount = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

const isExploring = (call: AtifToolCall) =>
  call.function_name === "Read" || SEARCH_TOOLS.has(call.function_name);

export const getTrajectory = (trajectory: AtifTrajectory) => {
  const entries: TrajectoryEntry[] = [];
  for (const step of trajectory.steps) {
    const key = `${step.step_id}`;
    if (step.message.trim() !== "")
      entries.push({ kind: "message", key, source: step.source, text: step.message });
    const calls = step.tool_calls ?? [];
    const tools = calls
      .map((call, index) => ({ call, output: step.observation?.results[index]?.content ?? "" }))
      .filter((tool) => tool.call.function_name !== REPORT_TOOL);
    const last = entries.at(-1);
    if (
      tools.length > 0 &&
      last?.kind === "work" &&
      [...last.tools, ...tools].every((tool) => isExploring(tool.call))
    )
      last.tools.push(...tools);
    else if (tools.length > 0) entries.push({ kind: "work", key: `${key} work`, tools });
    for (const call of calls)
      if (call.function_name === REPORT_TOOL)
        entries.push({ kind: "report", key: `${key} report`, text: getArgument(call, "message") });
  }
  return entries;
};

export const getToolLabel = (call: AtifToolCall): StepLabel => {
  const path = getArgument(call, "file_path");
  const offset = call.arguments.offset;
  const limit = call.arguments.limit;
  if (call.function_name === "Read")
    return {
      action: "Read",
      details:
        typeof offset === "number" && typeof limit === "number"
          ? `${getBaseName(path)} L${offset}-${offset + limit - 1}`
          : getBaseName(path),
    };
  if (call.function_name === "Write") return { action: "Created", details: getBaseName(path) };
  if (EDIT_TOOLS.has(call.function_name)) return { action: "Edited", details: getBaseName(path) };
  if (call.function_name === "Bash")
    return {
      action: "Ran",
      details: getArgument(call, "description") || getArgument(call, "command").split("\n")[0],
    };
  if (SEARCH_TOOLS.has(call.function_name))
    return { action: "Searched", details: getArgument(call, "pattern") };
  if (call.function_name === "WebFetch")
    return { action: "Fetched", details: getArgument(call, "url").replace(/^https?:\/\//, "") };
  if (call.function_name === "WebSearch")
    return { action: "Searched the web for", details: getArgument(call, "query") };
  return { action: "Used", details: call.function_name };
};

export const getWorkLabel = (tools: TrajectoryTool[]): StepLabel => {
  if (tools.length === 1) return getToolLabel(tools[0].call);
  const names = tools.map((tool) => tool.call.function_name);
  const edited = new Set(
    tools
      .filter((tool) => EDIT_TOOLS.has(tool.call.function_name))
      .map((tool) => getBaseName(getArgument(tool.call, "file_path"))),
  );
  const read = new Set(
    tools
      .filter((tool) => tool.call.function_name === "Read")
      .map((tool) => getArgument(tool.call, "file_path")),
  );
  const searches = names.filter((name) => SEARCH_TOOLS.has(name)).length;
  const commands = names.filter((name) => name === "Bash").length;
  const pages = names.filter((name) => WEB_TOOLS.has(name)).length;
  const others = names.filter(
    (name) =>
      !EDIT_TOOLS.has(name) &&
      !SEARCH_TOOLS.has(name) &&
      !WEB_TOOLS.has(name) &&
      name !== "Read" &&
      name !== "Bash",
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
    { action: "Fetched", verb: "fetched", count: pages, text: getCount(pages, "page", "pages") },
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

export const getToolInput = (call: AtifToolCall) =>
  call.function_name === "Bash"
    ? `$ ${getArgument(call, "command")}`
    : call.function_name === "Read"
      ? getArgument(call, "file_path")
      : JSON.stringify(call.arguments, null, 2);
