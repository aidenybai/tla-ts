import type { Library } from "../../../tla-ts/src/typescript/program";
import { compileJsTla } from "../../../tla-ts/src/typescript/spec/api";
import type { JsTlaRuntime } from "../../../tla-ts/src/typescript/spec/prepare";
import type { Compilation } from "./compilation";

const DEFINITION_END = /\n(?=\S)/g;

export const getSourceMarks = (compiled: ReturnType<typeof compileJsTla>) =>
  compiled.regions.map((region) => ({
    name: region.name,
    start: region.start,
    end: region.end,
  }));

export const getJsTlaCompilation = (
  source: string,
  fileName: string,
  runtime: JsTlaRuntime,
  files: ReadonlyMap<string, string>,
  library?: Library,
): Compilation => {
  const compiled = compileJsTla({ source, fileName, files }, runtime, { library });
  const code = compiled.loadModule("ProgramCode") ?? "";
  return {
    source,
    tla: code.trimEnd(),
    sourceMarks: getSourceMarks(compiled),
    outputMarks: compiled.regions.flatMap((region) =>
      region.definitions.flatMap((definition) => {
        const start = code.search(new RegExp(`^${definition}\\b`, "m"));
        if (start === -1) return [];
        DEFINITION_END.lastIndex = start;
        return [{ name: region.name, start, end: DEFINITION_END.exec(code)?.index ?? code.length }];
      }),
    ),
  };
};
