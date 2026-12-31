import { Script } from "node:vm";
import { typescript6 } from "./typescript-6";

interface LoadedModule {
  calls: (() => void)[];
  read: () => string;
}

export const countStatesInNode = (source: string, calls: string[], read: string): number => {
  const code = typescript6.transpile(source.replaceAll(/^\s*export /gm, ""), {
    target: typescript6.ScriptTarget.ESNext,
  });
  const script = new Script(
    `(() => { "use strict"; ${code}\nreturn { calls: [${calls.map((call) => `() => { ${call}; }`).join(", ")}], read: () => JSON.stringify(${read}) }; })()`,
  );
  const load = (): LoadedModule => script.runInThisContext();
  const seen = new Set([load().read()]);
  const paths: number[][] = [[]];
  for (const path of paths) {
    for (const next of calls.keys()) {
      const module = load();
      for (const index of [...path, next]) module.calls[index]();
      const state = module.read();
      if (seen.has(state)) continue;
      seen.add(state);
      paths.push([...path, next]);
    }
  }
  return seen.size;
};
