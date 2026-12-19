export const ATIF_SCHEMA_VERSION = "ATIF-v1.8";

export interface AtifToolCall {
  tool_call_id: string;
  function_name: string;
  arguments: Record<string, unknown>;
}

export interface AtifObservationResult {
  source_call_id: string;
  content: string;
}

export interface AtifStep {
  step_id: number;
  timestamp: string;
  source: "user" | "agent";
  message: string;
  model_name?: string;
  tool_calls?: AtifToolCall[];
  observation?: { results: AtifObservationResult[] };
}

export interface AtifTrajectory {
  schema_version: typeof ATIF_SCHEMA_VERSION;
  trajectory_id: string;
  session_id: string;
  agent: { name: string; version: string; model_name: string };
  steps: AtifStep[];
  final_metrics: { total_steps: number };
  extra: { bugs: string[] };
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isToolCall = (value: unknown): value is AtifToolCall =>
  isRecord(value) &&
  typeof value.tool_call_id === "string" &&
  typeof value.function_name === "string" &&
  isRecord(value.arguments);

const isStep = (value: unknown): value is AtifStep =>
  isRecord(value) &&
  typeof value.step_id === "number" &&
  typeof value.timestamp === "string" &&
  (value.source === "user" || value.source === "agent") &&
  typeof value.message === "string" &&
  (value.tool_calls === undefined ||
    (Array.isArray(value.tool_calls) && value.tool_calls.every(isToolCall))) &&
  (value.observation === undefined ||
    (isRecord(value.observation) &&
      Array.isArray(value.observation.results) &&
      value.observation.results.every(
        (result) =>
          isRecord(result) &&
          typeof result.source_call_id === "string" &&
          typeof result.content === "string",
      )));

export const isAtifTrajectory = (value: unknown): value is AtifTrajectory =>
  isRecord(value) &&
  value.schema_version === ATIF_SCHEMA_VERSION &&
  typeof value.trajectory_id === "string" &&
  isRecord(value.agent) &&
  typeof value.agent.model_name === "string" &&
  Array.isArray(value.steps) &&
  value.steps.every(isStep) &&
  isRecord(value.extra) &&
  Array.isArray(value.extra.bugs);
