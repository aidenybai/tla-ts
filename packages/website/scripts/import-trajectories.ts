import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  type AtifObservationResult,
  type AtifStep,
  type AtifToolCall,
  type AtifTrajectory,
  isRecord,
} from "../src/lib/atif";

const OUTPUT_DIRECTORY = join(import.meta.dirname, "../public/trajectories");
const MAX_TEXT = 8000;
const KEPT_HEAD = 6000;
const KEPT_TAIL = 1500;
const USER_NAME = userInfo().username;
const REDACTIONS: [RegExp, string][] = [
  [/<system-reminder>[\s\S]*?<\/system-reminder>\s*/g, ""],
  [/\/private\/tmp\/claude-\d+\/s\/[0-9a-f]+\/scratchpad/g, "/tmp/scratchpad"],
  [/(?:\/private)?\/tmp\/claude-\d+/g, "/tmp/claude"],
  [/(?:\/private)?\/?\bvar\/folders(?:\/[\w+-]+){0,2}(?:\/T\b)?/g, "/tmp"],
  [new RegExp(hostname().split(".")[0], "gi"), "host"],
  [/\bip(?:-\d+){4}(?:\.[a-z0-9-]+)*/g, "host"],
  [/\/(?:Users|home)\/[A-Za-z0-9._-]+/g, "~"],
  [/-Users-[A-Za-z0-9._]+-/g, "-home-"],
  [new RegExp(`-home-${USER_NAME}-`, "g"), "-home-"],
  [new RegExp(`[A-Za-z]*/${USER_NAME}/(?=Developer/)`, "g"), "~/"],
  [/\bDeveloper\/(?!tla-ts\b)[A-Za-z0-9._-]+/g, "Developer/[project]"],
  [
    new RegExp(
      `(?<!/)\\b${USER_NAME}(?=\\s+(?:staff|wheel|admin|${USER_NAME}|\\d+u|\\d[\\d.]*[KMG]?)\\b|\\))`,
      "g",
    ),
    "user",
  ],
  [
    /[A-Za-z0-9._%+-]+@(?![a-z]\d?\.|(?:example|evil|foo|host|domain|github)\.)(?:[A-Za-z][A-Za-z0-9-]*\.)+[a-z]{2,}\b/g,
    "[email]",
  ],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[secret]"],
  [
    /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|npm_[A-Za-z0-9]{30,}|glpat-[\w-]{20,}|hf_[A-Za-z0-9]{30,}|vc[a-z]_[A-Za-z0-9]{20,}|AIza[\w-]{35})/g,
    "[secret]",
  ],
  [/\b(?:xox[abprs]-[A-Za-z0-9-]{10,}|A[KS]IA[0-9A-Z]{16})\b/g, "[secret]"],
  [/\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{20,}/g, "[secret]"],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{20,}/g, "$1 [secret]"],
  [
    /\b([A-Z][A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|ACCESS_KEY|PRIVATE_KEY)=["']?)[^\s"'$]{8,}/g,
    "$1[secret]",
  ],
];

interface MappingEntry {
  slug: string;
  transcript: string;
  agent: string;
}

const getString = (value: unknown) => (typeof value === "string" ? value : "");

const getBlocks = (message: unknown) =>
  isRecord(message) && Array.isArray(message.content) ? message.content.filter(isRecord) : [];

const clean = (text: string) => {
  const redacted = REDACTIONS.reduce(
    (current, redaction) => current.replace(redaction[0], redaction[1]),
    text,
  );
  return redacted.length <= MAX_TEXT
    ? redacted
    : `${redacted.slice(0, KEPT_HEAD)}\n… ${redacted.length - KEPT_HEAD - KEPT_TAIL} characters cut …\n${redacted.slice(-KEPT_TAIL)}`;
};

const cleanValue = (value: unknown): unknown => {
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value)) return value.map(cleanValue);
  if (isRecord(value))
    return Object.fromEntries(
      Object.entries(value).map((entry) => [entry[0], cleanValue(entry[1])]),
    );
  return value;
};

const getResultText = (content: unknown) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .filter(isRecord)
          .map((block) => (typeof block.text === "string" ? block.text : "[image]"))
          .join("\n")
      : "";

interface Session {
  id: string;
  agent: "claude-code" | "codex" | "opencode";
  sessionId: string;
  version: string;
  model: string;
  steps: AtifStep[];
  results: Map<string, string>;
}

const getLines = (transcript: string) =>
  readFileSync(transcript, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line): unknown => JSON.parse(line));

const getCleanArguments = (input: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(input).map((entry) => [entry[0], cleanValue(entry[1])]));

const addToolCall = (steps: AtifStep[], call: AtifToolCall, timestamp: string, model: string) => {
  const last = steps.at(-1);
  if (last !== undefined && last.source === "agent")
    last.tool_calls = [...(last.tool_calls ?? []), call];
  else
    steps.push({
      step_id: 0,
      timestamp,
      source: "agent",
      message: "",
      model_name: model,
      tool_calls: [call],
    });
};

const readClaudeCode = (transcript: string): Session => {
  const steps: AtifStep[] = [];
  const results = new Map<string, string>();
  let lastMessageId = "";
  let sessionId = "";
  let version = "";
  let model = "";
  for (const entry of getLines(transcript)) {
    if (!isRecord(entry) || entry.isMeta === true || !isRecord(entry.message)) continue;
    const timestamp = getString(entry.timestamp);
    sessionId ||= getString(entry.sessionId);
    version ||= getString(entry.version);
    if (entry.type === "user") {
      const prompt =
        typeof entry.message.content === "string"
          ? entry.message.content
          : getBlocks(entry.message)
              .filter((block) => block.type === "text")
              .map((block) => getString(block.text))
              .join("\n\n");
      for (const block of getBlocks(entry.message))
        if (block.type === "tool_result")
          results.set(getString(block.tool_use_id), clean(getResultText(block.content)));
      if (clean(prompt).trim() !== "")
        steps.push({ step_id: 0, timestamp, source: "user", message: clean(prompt) });
    } else if (entry.type === "assistant") {
      const messageId = getString(entry.message.id);
      model ||= getString(entry.message.model);
      const last = steps.at(-1);
      const step: AtifStep =
        last !== undefined && last.source === "agent" && messageId === lastMessageId
          ? last
          : { step_id: 0, timestamp, source: "agent", message: "", model_name: model };
      if (step !== last) steps.push(step);
      lastMessageId = messageId;
      for (const block of getBlocks(entry.message)) {
        if (block.type === "text" && getString(block.text).trim() !== "")
          step.message = [step.message, clean(getString(block.text))].filter(Boolean).join("\n\n");
        if (block.type === "tool_use" && isRecord(block.input))
          step.tool_calls = [
            ...(step.tool_calls ?? []),
            {
              tool_call_id: getString(block.id),
              function_name: getString(block.name),
              arguments: getCleanArguments(block.input),
            },
          ];
      }
    }
  }
  return {
    id: basename(transcript, ".jsonl")
      .replace(/^agent-/, "")
      .slice(0, 8),
    agent: "claude-code",
    sessionId,
    version,
    model,
    steps,
    results,
  };
};

const isInjectedCodexText = (text: string) =>
  text.startsWith("<") || text.startsWith("# AGENTS.md instructions");

const getCodexArguments = (payload: Record<string, unknown>): Record<string, unknown> => {
  if (typeof payload.input === "string") return { input: clean(payload.input) };
  const parsed: unknown = JSON.parse(getString(payload.arguments) || "{}");
  return isRecord(parsed) ? getCleanArguments(parsed) : {};
};

const readCodex = (transcript: string): Session => {
  const steps: AtifStep[] = [];
  const results = new Map<string, string>();
  let sessionId = "";
  let version = "";
  let model = "";
  for (const entry of getLines(transcript)) {
    if (!isRecord(entry) || !isRecord(entry.payload)) continue;
    const payload = entry.payload;
    const timestamp = getString(entry.timestamp);
    if (entry.type === "session_meta") {
      sessionId = getString(payload.id);
      version = getString(payload.cli_version);
    }
    if (entry.type === "turn_context") model ||= getString(payload.model);
    if (entry.type !== "response_item") continue;
    if (payload.type === "message" && (payload.role === "user" || payload.role === "assistant")) {
      const message = clean(
        getBlocks(payload)
          .map((block) => getString(block.text))
          .filter((text) => !isInjectedCodexText(text))
          .join("\n\n"),
      );
      if (message.trim() !== "")
        steps.push(
          payload.role === "user"
            ? { step_id: 0, timestamp, source: "user", message }
            : { step_id: 0, timestamp, source: "agent", message, model_name: model },
        );
    }
    if (payload.type === "custom_tool_call" || payload.type === "function_call")
      addToolCall(
        steps,
        {
          tool_call_id: getString(payload.call_id),
          function_name: getString(payload.name),
          arguments: getCodexArguments(payload),
        },
        timestamp,
        model,
      );
    if (payload.type === "custom_tool_call_output" || payload.type === "function_call_output")
      results.set(getString(payload.call_id), clean(getResultText(payload.output)));
  }
  return { id: sessionId.slice(0, 8), agent: "codex", sessionId, version, model, steps, results };
};

const getRecord = (text: unknown): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(getString(text) || "{}");
  return isRecord(parsed) ? parsed : {};
};

const readOpencode = (transcript: string): Session => {
  const location = transcript.split("#");
  const sessionId = location[1];
  const database = new DatabaseSync(location[0], { readOnly: true });
  const session = database.prepare("select version from session_v2 where id = ?").get(sessionId);
  const parts = Map.groupBy(
    database
      .prepare(
        "select message_id, data from session_part where session_id = ? order by message_id, ordinal",
      )
      .all(sessionId),
    (part) => getString(part.message_id),
  );
  const messages = database
    .prepare(
      "select id, type, time_created, data from session_message where session_id = ? order by seq",
    )
    .all(sessionId);
  database.close();
  const steps: AtifStep[] = [];
  const results = new Map<string, string>();
  let model = "";
  for (const row of messages) {
    const data = getRecord(row.data);
    const timestamp = new Date(Number(row.time_created)).toISOString();
    if (row.type === "user" && clean(getString(data.text)).trim() !== "")
      steps.push({ step_id: 0, timestamp, source: "user", message: clean(getString(data.text)) });
    if (row.type !== "assistant") continue;
    model ||= isRecord(data.model) ? getString(data.model.id) : "";
    const step: AtifStep = {
      step_id: 0,
      timestamp,
      source: "agent",
      message: "",
      model_name: model,
    };
    for (const part of (parts.get(getString(row.id)) ?? []).map((innerPart) =>
      getRecord(innerPart.data),
    )) {
      if (part.type === "text" && getString(part.text).trim() !== "")
        step.message = [step.message, clean(getString(part.text))].filter(Boolean).join("\n\n");
      if (part.type !== "tool" || !isRecord(part.state)) continue;
      const state = part.state;
      step.tool_calls = [
        ...(step.tool_calls ?? []),
        {
          tool_call_id: getString(part.id),
          function_name: getString(part.name),
          arguments: isRecord(state.input) ? getCleanArguments(state.input) : {},
        },
      ];
      results.set(
        getString(part.id),
        clean(
          isRecord(state.error) ? getString(state.error.message) : getResultText(state.content),
        ),
      );
    }
    steps.push(step);
  }
  return {
    id: sessionId.slice(-8),
    agent: "opencode",
    sessionId,
    version: isRecord(session) ? getString(session.version) : "",
    model,
    steps,
    results,
  };
};

const readSession = (transcript: string) => {
  if (transcript.includes(".db#")) return readOpencode(transcript);
  const first = getLines(transcript)[0];
  return isRecord(first) && first.type === "session_meta"
    ? readCodex(transcript)
    : readClaudeCode(transcript);
};

const getTrajectory = (transcript: string, agent: string, bugs: string[]): AtifTrajectory => {
  const session = readSession(transcript);
  const answered = session.steps
    .filter((step) => step.message.trim() !== "" || (step.tool_calls ?? []).length > 0)
    .map((step, index): AtifStep => {
      const calls = step.tool_calls ?? [];
      const observed: AtifObservationResult[] = calls.map((call) => ({
        source_call_id: call.tool_call_id,
        content: session.results.get(call.tool_call_id) ?? "",
      }));
      return calls.length === 0
        ? { ...step, step_id: index + 1 }
        : { ...step, step_id: index + 1, observation: { results: observed } };
    });
  return {
    schema_version: "ATIF-v1.8",
    trajectory_id: `${agent}-${session.id}`,
    session_id: session.sessionId,
    agent: { name: session.agent, version: session.version, model_name: session.model },
    steps: answered,
    final_metrics: { total_steps: answered.length },
    extra: { bugs },
  };
};

const mapping: unknown = JSON.parse(readFileSync(process.argv[2], "utf8"));
const entries = (Array.isArray(mapping) ? mapping : []).filter(
  (entry): entry is MappingEntry =>
    isRecord(entry) &&
    typeof entry.slug === "string" &&
    typeof entry.transcript === "string" &&
    typeof entry.agent === "string",
);
mkdirSync(OUTPUT_DIRECTORY, { recursive: true });
for (const group of Map.groupBy(entries, (entry) => entry.transcript)) {
  const trajectory = getTrajectory(
    group[0],
    group[1][0].agent,
    group[1].map((entry) => entry.slug).toSorted(),
  );
  writeFileSync(
    join(OUTPUT_DIRECTORY, `${trajectory.trajectory_id}.json`),
    `${JSON.stringify(trajectory, null, 2)}\n`,
  );
  console.log(trajectory.trajectory_id, trajectory.steps.length, "steps");
}
