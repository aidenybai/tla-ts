import type { TraceStep } from "./search";

export interface Token {
  content: string;
  style: Record<string, string>;
}

export interface Source {
  code: string;
  lines: Token[][];
}

export interface CompiledExample {
  fileName: string;
  typescript: Source;
  /** A unit test of the example that tries one case, which the tour shows under the code. */
  test: Source;
  sourceMarks: Mark[];
}

export interface Benchmark {
  name: string;
  tlcSeconds: number;
  tlaTsSeconds: number;
  speedup: string;
}

export interface Mark {
  start: number;
  end: number;
  name: string;
}

interface HeadingBlock {
  kind: "heading";
  text: string;
}

interface ParagraphBlock {
  kind: "paragraph";
  text: string;
}

interface CodeBlock {
  kind: "code";
  source: Source;
}

export interface BugModelBlock {
  kind: "model";
  typescript: Source;
  tla: Source;
  trace: TraceStep[];
}

interface TableBlock {
  kind: "table";
  header: string[];
  rows: string[][];
}

interface ListBlock {
  kind: "list";
  isOrdered: boolean;
  items: string[];
}

interface DiffLine {
  kind: "addition" | "deletion" | "context";
  number: number;
  tokens: Token[];
}

export interface DiffHunk {
  lines: DiffLine[];
}

export const getDiffSummary = (additions: number, deletions: number) =>
  `${additions} ${additions === 1 ? "line" : "lines"} added, ${deletions} removed`;

interface DiffBlock {
  kind: "diff";
  path: string;
  hunks: DiffHunk[];
}

export type ContentBlock =
  | HeadingBlock
  | ParagraphBlock
  | CodeBlock
  | BugModelBlock
  | TableBlock
  | ListBlock
  | DiffBlock;

export interface ContentSection {
  title: string;
  blocks: ContentBlock[];
}

export interface Chapter {
  title: string;
  summary: string;
  blocks: ContentBlock[];
  sections: ContentSection[];
}

export type BugCategory = "correctness" | "security" | "performance";

export interface Logo {
  viewBox: string;
  path: string;
}

export interface BugTrajectory {
  id: string;
  agent: string;
  model: string;
  stepCount: number;
}

export interface BugListing {
  slug: string;
  project: string;
  category: BugCategory;
  downloads: number;
  stars: number;
  title: string;
  summary: string;
  additions: number;
  deletions: number;
  logo?: Logo;
  trajectory?: BugTrajectory;
}
