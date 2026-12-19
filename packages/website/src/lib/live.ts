export type LiveSeverity = "low" | "medium" | "high";

export interface LiveProject {
  name: string;
  repository: string;
  index: number;
  total: number;
  startedAt: string;
}

export interface LiveBug {
  time: string;
  project: string;
  severity: LiveSeverity;
  location: string;
  title: string;
  evidence: string;
}

export interface LiveThought {
  kind: "thought";
  time: string;
  text: string;
  durationMs: number;
}

export interface LiveMessage {
  kind: "message";
  time: string;
  text: string;
}

export interface LiveTool {
  kind: "tool";
  time: string;
  tool: string;
  input: string;
  output: string;
}

export type LiveItem = LiveThought | LiveMessage | LiveTool;

export interface LiveUpdate {
  project: LiveProject | null;
  stepStartedAt: string | null;
  bugs: LiveBug[];
  transcript: LiveItem[];
}

export interface LiveState extends LiveUpdate {
  receivedAt: string;
}
