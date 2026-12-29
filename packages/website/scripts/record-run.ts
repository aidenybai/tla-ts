import { TlaError } from "../../tla-ts/src/errors";
import type { CompileRequest } from "../src/lib/js-tla-worker";
import { runCheck, type Checker } from "../src/lib/run-check";
import { UNFINISHED_TITLE } from "../src/lib/run-error";

export const recordRun = async (program: CompileRequest, checker: Checker) => {
  const run = () => runCheck({ typescript: program }, checker, () => {});
  const result = await run();
  if (result.title === UNFINISHED_TITLE) {
    throw new TlaError(`The check of ${program.fileName} couldn't finish: ${result.detail}`);
  }
  const recorded = JSON.stringify(result);
  if (JSON.stringify(await run()) !== recorded) {
    throw new TlaError(`${program.fileName} gives another result when it runs again`);
  }
  return recorded;
};
