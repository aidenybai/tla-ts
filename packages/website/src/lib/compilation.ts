import type { Mark, Source, Token } from "./site-data";

export const BUILT_OUTPUT_LINES = 60;

export const getSourceLanguage = (fileName: string) =>
  fileName.endsWith(".tsx") ? "tsx" : "typescript";

export interface Compilation {
  name: string;
  source: string;
  tla: string;
  config: string;
  modules: Record<string, string>;
  sourceMarks: Mark[];
  outputMarks: Mark[];
}

export interface Precompiled {
  fileName: string;
  source: string;
  typescript: Token[][];
  compilation: Compilation;
  tla: Source;
}
