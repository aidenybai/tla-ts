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

export interface LiveText {
  kind: "thought" | "message";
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

export type LiveItem = LiveText | LiveTool;

export interface LiveUpdate {
  project: LiveProject | null;
  stepStartedAt: string | null;
  bugs: LiveBug[];
  transcript: LiveItem[];
}

export interface LiveState extends LiveUpdate {
  receivedAt: string;
}
