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

interface TableBlock {
  kind: "table";
  header: string[];
  rows: string[][];
}

export type ContentBlock = HeadingBlock | ParagraphBlock | CodeBlock | TableBlock;

export interface ContentSection {
  title: string;
  blocks: ContentBlock[];
}
