import type { ProgramSystem } from "../typescript/system";
import { desugar, type DesugarPurpose } from "./desugar";

export const createLanguageSystem = (
  system: ProgramSystem,
  purpose: DesugarPurpose,
): ProgramSystem => ({
  ...system,
  readFile: (path) => {
    const text = system.readFile(path);
    return text === undefined || !/(?<!\.d)\.[cm]?tsx?$/.test(path)
      ? text
      : desugar(text, path, purpose);
  },
});
