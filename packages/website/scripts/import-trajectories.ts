import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, join } from "node:path";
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
const REDACTIONS: [RegExp, string][] = [
  [/<system-reminder>[\s\S]*?<\/system-reminder>\s*/g, ""],
  [/\/private\/tmp\/claude-\d+\/s\/[0-9a-f]+\/scratchpad/g, "/tmp/scratchpad"],
  [/\/private\/tmp\/claude-\d+/g, "/tmp/claude"],
  [/\/Users\/[A-Za-z0-9._-]+/g, "~"],
  [/-Users-[A-Za-z0-9._]+-/g, "-home-"],
  [new RegExp(`\\b${userInfo().username}(?=\\s+(?:staff|wheel|admin)\\b)`, "g"), "user"],
  [/[A-Za-z0-9._%+-]+@(?:million\.dev|gmail\.com)/g, "[email]"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[secret]"],
  [
    /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|npm_[A-Za-z0-9]{30,})/g,
    "[secret]",
  ],
  [/\b(?:xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, "[secret]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g, "Bearer [secret]"],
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
          .map((block) => (block.type === "text" ? getString(block.text) : "[image]"))
          .join("\n")
      : "";

const getTrajectory = (transcript: string, agent: string, bugs: string[]): AtifTrajectory => {
  const steps: AtifStep[] = [];
  const results = new Map<string, string>();
  let lastMessageId = "";
  let sessionId = "";
  let version = "";
  let model = "";
  for (const line of readFileSync(transcript, "utf8").split("\n")) {
    if (line === "") continue;
    const entry: unknown = JSON.parse(line);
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
        if (block.type === "tool_use" && isRecord(block.input)) {
          const call: AtifToolCall = {
            tool_call_id: getString(block.id),
            function_name: getString(block.name),
            arguments: Object.fromEntries(
              Object.entries(block.input).map((input) => [input[0], cleanValue(input[1])]),
            ),
          };
          step.tool_calls = [...(step.tool_calls ?? []), call];
        }
      }
    }
  }
  const answered = steps
    .filter((step) => step.message.trim() !== "" || (step.tool_calls ?? []).length > 0)
    .map((step, index): AtifStep => {
      const calls = step.tool_calls ?? [];
      const observed: AtifObservationResult[] = calls.map((call) => ({
        source_call_id: call.tool_call_id,
        content: results.get(call.tool_call_id) ?? "",
      }));
      return calls.length === 0
        ? { ...step, step_id: index + 1 }
        : { ...step, step_id: index + 1, observation: { results: observed } };
    });
  return {
    schema_version: "ATIF-v1.8",
    trajectory_id: `${agent}-${basename(transcript, ".jsonl")
      .replace(/^agent-/, "")
      .slice(0, 8)}`,
    session_id: sessionId,
    agent: { name: "claude-code", version, model_name: model },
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
