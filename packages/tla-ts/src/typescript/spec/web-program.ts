import { join } from "node:path";
import { fileSystem } from "../../file-system";
import { compileToJsTla, type JsTlaSpec } from "./compile";
import { foldNames } from "./library";
import type { Page } from "./page";
import { prepareRuntime, prepareWeb } from "./prepare";

export interface WebProgramRuntime {
  compilePage: (page: Page, steps: string, config: string) => JsTlaSpec;
}

export const createWebRuntime = (directory: string): WebProgramRuntime => {
  const read = (name: string) => fileSystem.readFileSync(join(directory, name), "utf8");
  const runtime = prepareRuntime(directory);
  const web = prepareWeb(
    { dom: read("DOM.tla"), worker: read("Worker.tla"), workerConfig: read("Worker.cfg") },
    runtime,
  );
  const addWeb = (spec: JsTlaSpec, config: string): JsTlaSpec => ({
    ...spec,
    config: `${spec.config}${config}`,
    preparedModules: [...spec.preparedModules, ...web.modules],
    learnKeys: (keys) => addWeb(spec.learnKeys(keys), config),
  });
  return {
    compilePage: (page: Page, steps: string, config: string) =>
      addWeb(
        compileToJsTla("", "page.js", runtime, {
          isModule: false,
          model: {
            steps: foldNames(steps),
            entries: [],
            extensions: ["ESDom", "ESWorker"],
            reads: web.text,
            web: { ...web.library, page },
          },
        }),
        config,
      ),
  };
};
