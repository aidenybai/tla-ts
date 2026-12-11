import type { RunResult } from "./run-worker";

export const UNFINISHED_TITLE = "The check couldn't finish";

export const getErrorResult = (title: string, detail?: string): RunResult => ({
  status: "failed",
  title,
  detail,
  activeLine: undefined,
  notes: [],
});
