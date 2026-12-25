/// <reference types="vite-plus/client" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { Compilation } from "../../../website/src/lib/compilation";
import { createHighlighter } from "../../../website/src/lib/highlighter";
import { getJsTlaCompilation } from "../../../website/src/lib/js-tla";
import { getLineMarks } from "../../../website/src/lib/line-marks";
import {
  getFoldedRows,
  getFoldedTokens,
  getOutputRows,
} from "../../../website/src/lib/output-rows";
import { prepareRuntime } from "../../src/typescript/spec/prepare";

const PACKAGE = join(import.meta.dirname, "../..");
const QUOTED = String.raw`export let note = "(* open";
export const write = () => { note = "a \"quote\" \\"; };
export const close = () => { note = '*) \\* " \r\n\t\f\u2028'; };
export const isText = () => note !== "\\";`;

const runtime = prepareRuntime(join(PACKAGE, "ecmascript"));
const highlight = await createHighlighter();

const programs = [
  {
    fileName: "likes.ts",
    source: readFileSync(join(PACKAGE, "../website/src/examples/likes.ts"), "utf8").trim(),
  },
  {
    fileName: "two-phase.ts",
    source: readFileSync(
      join(PACKAGE, "tests/fixtures/typescript/examples/two-phase/two-phase.ts"),
      "utf8",
    ).trim(),
  },
  { fileName: "quoted.ts", source: QUOTED },
].map((program) => ({
  fileName: program.fileName,
  compilation: getJsTlaCompilation(program.source, program.fileName, runtime, undefined),
}));

const getShownNumbers = (compilation: Compilation) =>
  getFoldedRows(compilation).flatMap((row) => (row.kind === "line" ? [row.number] : []));

describe("highlight the TLA+ that the playground shows", () => {
  it("colors the end of a line that takes longer than Shiki's limit of 500 ms", () => {
    const line = `Units == <<${"7, ".repeat(150_000)}7>>`;
    expect(highlight(line, "tlaplus").lines[0].at(-2)).toEqual(
      highlight("<<7>>", "tlaplus").lines[0].at(-2),
    );
  });

  it.each(programs)("gives each line of $fileName its tokens in the whole module", (program) => {
    const tla = program.compilation.tla;
    expect(tla.split("\n").map((line) => highlight(line, "tlaplus").lines)).toEqual(
      highlight(tla, "tlaplus").lines.map((tokens) => [tokens]),
    );
  });

  it.each(programs)("highlights only the lines of $fileName outside the folds", (program) => {
    const lines = program.compilation.tla.split("\n");
    const highlighted: string[] = [];
    const tokens = getFoldedTokens(program.compilation, (code, language) => {
      highlighted.push(code);
      return highlight(code, language);
    });
    const shown = getShownNumbers(program.compilation);
    expect(Object.keys(tokens).map(Number)).toEqual(shown);
    expect(highlighted).toEqual(shown.map((number) => lines[number - 1]));
    expect(highlighted.length).toBeLessThan(lines.length / 2);
  });

  it("adds the lines of a fold that is open", () => {
    const compilation = programs[0].compilation;
    const lines = compilation.tla.split("\n");
    const fold = getFoldedRows(compilation).find((row) => row.kind === "fold");
    if (fold === undefined) throw new Error("likes.ts compiles without runtime code");
    const start = lines.indexOf(fold.name) + 1;
    const input = {
      lines,
      lineMarks: getLineMarks(lines, compilation.outputMarks),
      source: compilation.source,
      sourceMarks: compilation.sourceMarks,
      openFolds: new Set([fold.name]),
      pinnedLines: new Set<number>(),
    };
    const rows = getOutputRows(input);
    const position = rows.findIndex((row) => row.kind === "fold" && row.isOpen);
    expect(rows.slice(position, position + fold.lineCount + 1)).toEqual([
      { ...fold, isOpen: true },
      ...Array.from({ length: fold.lineCount }, (_value, index) => ({
        kind: "line",
        number: start + index,
      })),
    ]);
    expect(
      getOutputRows({ ...input, openFolds: new Set(), pinnedLines: new Set([start + 1]) }),
    ).toEqual(rows);
  });
});
