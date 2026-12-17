import { join } from "node:path";
import { TlaConfigError } from "../../tla-ts/src/errors";

interface NpmConformanceOptions {
  package: string | undefined;
  /** Write journals and reports here instead of .results/npm. */
  output: string;
}

export const getNpmConformanceOptions = (args: string[]): NpmConformanceOptions => {
  const options = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (
      (flag !== "--package" && flag !== "--output") ||
      value === undefined ||
      value.length === 0 ||
      value.startsWith("--") ||
      options.has(flag)
    ) {
      throw new TlaConfigError("Usage: npm-conformance [--package <name>] [--output <directory>]");
    }
    options.set(flag, value);
  }
  return {
    package: options.get("--package"),
    output: options.get("--output") ?? join(import.meta.dirname, "../.results/npm"),
  };
};
