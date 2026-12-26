import {
  isStackOverflow,
  TlaError,
  TlaStackLimitError,
  TlaStackOverflowError,
} from "../../../tla-ts/src/errors";
import type { JsTlaHost } from "../../../tla-ts/src/typescript/spec/prepare";
import { checkCodeLength } from "./code-length";
import type { CompileRequest, CompileResponse, JsTlaRequest, JsTlaResponse } from "./js-tla-worker";
import { getFoldedTokens } from "./output-rows";
import { runCheck, WORKER_STACK, type RunProgress } from "./run-check";
import { getErrorResult, UNFINISHED_TITLE } from "./run-error";

class LoadError extends Error {}

// HACK: @pierre/diffs resolves a language in a worker only when this flag says it isn't in one.
Object.assign(self, { __DIFFS_WORKER__: false });

const host: Promise<JsTlaHost> = fetch(
  new URL(`${import.meta.env.BASE_URL}js-tla-host.json`, import.meta.url),
)
  .then((response) => response.json())
  .catch(() => {
    throw new LoadError(
      "The checker’s JavaScript runtime didn’t load. Check your connection, then try again.",
    );
  });
const jsTla = Promise.all([
  import("./js-tla"),
  import("virtual:typescript-libraries"),
  import("virtual:package-files"),
  import("../../../tla-ts/src/typescript/program"),
  import("../../../tla-ts/src/typescript/spec/api"),
  import("../../../tla-ts/src/typescript/spec/prepare"),
  import("../../../tla-ts/src/typescript/spec/frame"),
  import("./highlighter"),
])
  .catch(() => {
    throw new LoadError("The checker’s code didn’t load. Check your connection, then try again.");
  })
  .then(async (entry) => ({
    library: entry[3].createLibrary(entry[1].default),
    files: entry[2].default,
    runtime: entry[5].prepareHostRuntime(await host),
    compile: entry[4].compileJsTla,
    getCompilation: entry[0].getJsTlaCompilation,
    getExportLines: entry[6].getExportLines,
    highlight: await entry[7].createHighlighter(),
  }));

void jsTla.then(() => self.postMessage({ isLoaded: true } satisfies JsTlaResponse));

const postProgress = (progress: RunProgress) =>
  self.postMessage({ progress } satisfies JsTlaResponse);

const getErrorMessage = (error: unknown) =>
  isStackOverflow(error) || error instanceof TlaStackOverflowError
    ? new TlaStackLimitError(WORKER_STACK).message
    : error instanceof TlaError
      ? error.message
      : `The checker failed: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`;

const getCompiled = async (request: CompileRequest): Promise<CompileResponse> => {
  const response = { source: request.source, fileName: request.fileName };
  try {
    const loaded = await jsTla;
    const compilation = loaded.getCompilation(
      request.source,
      request.fileName,
      loaded.runtime,
      loaded.files,
      loaded.library,
    );
    checkCodeLength(compilation.tla.length);
    return {
      ...response,
      kind: "compiled",
      compilation,
      tlaTokens: getFoldedTokens(compilation, loaded.highlight),
    };
  } catch (error) {
    if (error instanceof LoadError) throw error;
    return { ...response, kind: "failed", error: getErrorMessage(error) };
  }
};

self.onmessage = async (event: MessageEvent<JsTlaRequest>) => {
  const request = event.data;
  self.postMessage(
    await (
      "compile" in request
        ? getCompiled(request.compile).then((compiled): JsTlaResponse => ({ compiled }))
        : jsTla.then((loaded) => runCheck(request, loaded, postProgress))
    ).catch((error: unknown): JsTlaResponse =>
      error instanceof LoadError
        ? { unloaded: error.message }
        : getErrorResult(UNFINISHED_TITLE, getErrorMessage(error)),
    ),
  );
};

self.addEventListener("unhandledrejection", (event) => {
  self.postMessage(
    (event.reason instanceof LoadError
      ? { unloaded: event.reason.message }
      : { failed: getErrorMessage(event.reason) }) satisfies JsTlaResponse,
  );
});
