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

type ToolKind = "read" | "search" | "edit" | "write" | "command" | "fetch" | "web-search";

const REPORT_TOOL = "SubagentHandback";
const TOOL_KINDS = new Map<string, ToolKind>([
  ["Read", "read"],
  ["read", "read"],
  ["Grep", "search"],
  ["Glob", "search"],
  ["glob", "search"],
  ["Edit", "edit"],
  ["MultiEdit", "edit"],
  ["NotebookEdit", "edit"],
  ["edit", "edit"],
  ["Write", "write"],
  ["write", "write"],
  ["Bash", "command"],
  ["shell", "command"],
  ["exec", "command"],
  ["execute", "command"],
  ["WebFetch", "fetch"],
  ["webfetch", "fetch"],
  ["WebSearch", "web-search"],
  ["websearch", "web-search"],
]);

const getArgument = (call: AtifToolCall, name: string) => {
  const value = call.arguments[name];
  return typeof value === "string" ? value : "";
};

const getToolKind = (call: AtifToolCall) => TOOL_KINDS.get(call.function_name);

const isEditing = (call: AtifToolCall) => {
  const kind = getToolKind(call);
  return kind === "edit" || kind === "write";
};

const getPath = (call: AtifToolCall) => getArgument(call, "file_path") || getArgument(call, "path");

const getCommand = (call: AtifToolCall) => {
  const input = getArgument(call, "input");
  const quoted = /\bcmd:\s*("(?:[^"\\]|\\.)*")/.exec(input)?.[1];
  return (
    getArgument(call, "command") ||
    getArgument(call, "code") ||
    (quoted === undefined ? (/`([^`]+)`/.exec(input)?.[1] ?? input) : String(JSON.parse(quoted)))
  );
};

const getFirstLine = (text: string) => text.trim().split("\n")[0];

const getBaseName = (path: string) => path.split("/").at(-1) ?? path;

const getCount = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

const isExploring = (call: AtifToolCall) => {
  const kind = getToolKind(call);
  return kind === "read" || kind === "search";
};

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
  const path = getPath(call);
  const offset = call.arguments.offset;
  const limit = call.arguments.limit;
  const kind = getToolKind(call);
  if (kind === "read")
    return {
      action: "Read",
      details:
        typeof offset === "number" && typeof limit === "number"
          ? `${getBaseName(path)} L${offset}-${offset + limit - 1}`
          : getBaseName(path),
    };
  if (kind === "write") return { action: "Created", details: getBaseName(path) };
  if (kind === "edit") return { action: "Edited", details: getBaseName(path) };
  if (kind === "command")
    return {
      action: "Ran",
      details: getArgument(call, "description") || getFirstLine(getCommand(call)),
    };
  if (kind === "search") return { action: "Searched", details: getArgument(call, "pattern") };
  if (kind === "fetch")
    return { action: "Fetched", details: getArgument(call, "url").replace(/^https?:\/\//, "") };
  if (kind === "web-search")
    return { action: "Searched the web for", details: getArgument(call, "query") };
  if (call.function_name === "wait") return { action: "Waited", details: "for a running command" };
  if (call.function_name === "send_message_to_user_async")
    return { action: "Told the user", details: getFirstLine(getArgument(call, "message")) };
  if (call.function_name === "request_user_input_async")
    return { action: "Asked the user", details: "a question" };
  if (call.function_name === "spawn_agent")
    return { action: "Started a subagent for", details: getArgument(call, "task_name") };
  if (call.function_name === "subagent")
    return { action: "Started a subagent to", details: getArgument(call, "description") };
  return { action: "Used", details: call.function_name };
};

export const getWorkLabel = (tools: TrajectoryTool[]): StepLabel => {
  if (tools.length === 1) return getToolLabel(tools[0].call);
  const kinds = tools.map((tool) => getToolKind(tool.call));
  const edited = new Set(
    tools.filter((tool) => isEditing(tool.call)).map((tool) => getBaseName(getPath(tool.call))),
  );
  const read = new Set(
    tools.filter((tool) => getToolKind(tool.call) === "read").map((tool) => getPath(tool.call)),
  );
  const searches = kinds.filter((kind) => kind === "search").length;
  const commands = kinds.filter((kind) => kind === "command").length;
  const pages = kinds.filter((kind) => kind === "fetch" || kind === "web-search").length;
  const others = kinds.filter((kind) => kind === undefined).length;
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

const SINGLE_COMMAND =
  /^text\(await tools\.exec_command\(\{cmd:("(?:[^"\\]|\\.)*")(?:,"?\w+"?:[^,{}]+)*\}\)\);?$/;

export const getToolInput = (call: AtifToolCall) => {
  const kind = getToolKind(call);
  if (call.function_name === "Bash" || call.function_name === "shell")
    return `$ ${getArgument(call, "command")}`;
  if (kind === "command") {
    const input = getArgument(call, "input");
    const command = SINGLE_COMMAND.exec(input.trim())?.[1];
    return command === undefined
      ? input || getArgument(call, "code")
      : `$ ${String(JSON.parse(command))}`;
  }
  if (kind === "read") return getPath(call);
  return JSON.stringify(call.arguments, null, 2);
};
