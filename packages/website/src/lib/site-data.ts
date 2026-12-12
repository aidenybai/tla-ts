import type { Square } from "./maze";

export interface Token {
  content: string;
  style: Record<string, string>;
}

export interface Source {
  code: string;
  lines: Token[][];
}

export interface CompiledMaze {
  trace: Square[];
  visited: Square[];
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

export type ContentBlock = HeadingBlock | ParagraphBlock | CodeBlock | TableBlock | ListBlock;

export interface ContentSection {
  title: string;
  blocks: ContentBlock[];
}

export interface ChapterInfo {
  title: string;
  words: number;
}

export interface Chapter extends ChapterInfo {
  summary: string;
  blocks: ContentBlock[];
  sections: ContentSection[];
}
