import { TlaTraceError } from "../errors";
import { fileSystem } from "../file-system";
import { isPlainObject } from "../observed-values";
import { isError } from "../realm-checks";

const parseStep = (text: string, place: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new TlaTraceError(
      `${place} isn't JSON: ${isError(error) ? error.message : String(error)}. A trace file holds a JSON array of steps, or one step in JSON on each line.`,
    );
  }
};

/** Reads the steps of a JSON array, or of NDJSON where the text doesn't start with a bracket. */
export const readTraceFile = (path: string) => {
  if (!fileSystem.existsSync(path)) throw new TlaTraceError(`The trace file ${path} doesn't exist`);
  const text = fileSystem.readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  const parsed = text.trimStart().startsWith("[")
    ? parseStep(text, path)
    : text
        .split("\n")
        .flatMap((line, index) =>
          line.trim() === "" ? [] : [parseStep(line, `Line ${index + 1} of ${path}`)],
        );
  const steps: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  return steps.map((step, index) => {
    if (isPlainObject(step)) return step;
    throw new TlaTraceError(`Step ${index} of ${path} isn't an object`);
  });
};
