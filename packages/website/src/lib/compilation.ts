import type { RunResult } from "./run-check";
import type { Mark, Token } from "./site-data";

export const BUILT_OUTPUT_LINES = 60;

export const getSourceLanguage = (fileName: string) =>
  fileName.endsWith(".tsx") ? "tsx" : "typescript";

export interface Compilation {
  source: string;
  tla: string;
  sourceMarks: Mark[];
  outputMarks: Mark[];
}

export interface Precompiled {
  fileName: string;
  source: string;
  typescript: Token[][];
  compilation: Compilation;
  tlaTokens: Record<number, Token[]>;
  loadRun: (() => Promise<RunResult>) | undefined;
}
