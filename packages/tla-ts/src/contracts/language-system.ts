import type { ProgramSystem } from "../typescript/system";
import { desugar, refuseHelperNames, type DesugarPurpose } from "./desugar";

export const createLanguageSystem = (
  system: ProgramSystem,
  purpose: DesugarPurpose,
): ProgramSystem => ({
  ...system,
  readFile: (path) => {
    const text = system.readFile(path);
    if (text === undefined) return undefined;
    if (/(?<!\.d)\.[cm]?tsx?$/.test(path)) return desugar(text, path, purpose);
    if (/\.[cm]?jsx?$/.test(path)) refuseHelperNames(text, path);
    return text;
  },
});
