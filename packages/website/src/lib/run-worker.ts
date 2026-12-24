import { check, formatValue, TlaError, type CheckResult, type Value } from "tla";
import {
  isStackOverflow,
  STACK_OVERFLOW_MESSAGE,
  TlaDumpLimitError,
  TlaEndlessLoopError,
  TlaHeapBudgetError,
  TlaStackLimitError,
  TlaStackOverflowError,
} from "../../../tla-ts/src/errors";
import type { ExportChecks } from "../../../tla-ts/src/runtime";
import type { JsTlaHost } from "../../../tla-ts/src/typescript/spec/prepare";
import { checkCodeLength } from "./code-length";
import type { CompileRequest, CompileResponse, JsTlaRequest, JsTlaResponse } from "./js-tla-worker";
import { getErrorResult, UNFINISHED_TITLE } from "./run-error";
import { getCallName, getSearch, getTraceSearch, type Search } from "./search";

export interface RunRequest {
  typescript: CompileRequest;
}

export interface LineNote {
  line: number;
  text: string;
  tone: "neutral" | "danger";
}

export interface RunResult {
  status: "passed" | "failed" | "unchecked";
  title: string;
  detail?: string;
  activeLine: number | undefined;
  notes: LineNote[];
  search?: Search;
  graphNote?: string;
  heldLines?: string[];
}

export type RunProgress = { kind: "compiling" } | { kind: "checking"; states: number | undefined };

const MOST_GRAPH_STATES = 500;

const MOST_GRAPH_LENGTH = 10_000_000;

const MOST_STORED_VALUES = 50_000_000;

const MOST_HEAP_OBJECTS = 3_000_000;

const HELD_REASON = `its check ran out of the website's budget of ${MOST_HEAP_OBJECTS.toLocaleString("en-US")} heap objects and environments`;

const THROWN =
  /^The first argument of Assert evaluated to FALSE; the second argument was:\n?\s*"(.*)"$/s;

const NO_INVARIANT_DETAIL =
  "Every order of calls to the exported functions ran without an error. The program exports no invariant, which is a function that takes no parameters and returns a boolean, so no rule about its state was checked.";

const NO_EXPORT_DETAIL =
  "The program exports no functions. The checker calls a program's exported functions in every order, and this program only ran once from top to bottom, without an error.";

const MANY_STATES_NOTE = `The statechart is left out because the check found more than ${MOST_GRAPH_STATES} states.`;

const CHECKED_SECTION = /^(?:INVARIANTS?|PROPERTY|PROPERTIES|POSTCONDITIONS?)\b/m;

class GraphOmittedError extends Error {}

class LoadError extends Error {}

const getTitle = (result: CheckResult) => {
  const name = result.violation?.name;
  return {
    success: "No error found",
    error: result.failure?.message ?? "Error",
    "assumption-violation":
      result.violation?.message === undefined
        ? `Assumption ${name} is false`
        : `Evaluating assumption ${name} failed.\n${result.violation.message}`,
    "invariant-violation": `Invariant ${name} is violated`,
    "property-violation": `Property ${name} is violated`,
    "liveness-violation": `Property ${name} is violated`,
    "postcondition-violation": `Postcondition ${name} is false`,
    "periodic-violation": "Periodic is false",
    deadlock: "Deadlock reached",
  }[result.status];
};

const getNote = (line: number, text: string, tone: LineNote["tone"]): LineNote => ({
  line,
  text,
  tone,
});

const getStateVariables = (state: Record<string, Value>) =>
  Object.entries(state).map((entry) => `${entry[0]} = ${formatValue(entry[1])}`);

const getStateText = (state: Record<string, Value>) => getStateVariables(state).join(", ");

const getUncheckedResult = (detail: string): RunResult => ({
  status: "unchecked",
  title: "Nothing to check",
  detail,
  activeLine: undefined,
  notes: [],
});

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

const postProgress = (progress: RunProgress) =>
  self.postMessage({ progress } satisfies JsTlaResponse);

const getRun = async (request: RunRequest, heldExports: ReadonlyMap<number, string>) => {
  const loaded = await jsTla;
  postProgress({ kind: "compiling" });
  const spec = loaded.compile(
    { ...request.typescript, files: loaded.files },
    loaded.runtime,
    { library: loaded.library },
    heldExports,
  );
  checkCodeLength(spec.codeLength);
  const fileName = request.typescript.fileName;
  return {
    spec,
    shown: spec.preparedModules.find((prepared) => prepared.name === "ProgramCode")?.module,
    uncalledLine:
      spec.exportCounts === undefined
        ? undefined
        : loaded.getExportLines(spec.exportCounts, fileName.slice(fileName.lastIndexOf("/") + 1))
            .uncalled,
    exportTables: spec.exportTables,
    heldLines: spec.notes.filter((note) =>
      [...heldExports.values()].some((reason) => note.endsWith(`: ${reason}`)),
    ),
  };
};

interface CheckRunOptions {
  isSearchShown: boolean;
  exportChecks: ExportChecks | undefined;
}

const checkRun = async (
  spec: Awaited<ReturnType<typeof getRun>>["spec"],
  options: CheckRunOptions,
) => {
  const graphs: string[] = [];
  postProgress({ kind: "checking", states: undefined });
  const result = await check({
    ...spec,
    maxStoredValues: MOST_STORED_VALUES,
    maxHeapObjects: MOST_HEAP_OBJECTS,
    exportChecks: options.exportChecks,
    dump: options.isSearchShown
      ? { path: "search.dot", dot: true, actionLabels: true, maxLength: MOST_GRAPH_LENGTH }
      : undefined,
    writeFile: (_path, content) =>
      graphs.push(typeof content === "string" ? content : new TextDecoder().decode(content)),
    onProgress: (progress) => {
      if (progress.kind !== "progress") return;
      if (options.isSearchShown && progress.statistics.distinctStates > MOST_GRAPH_STATES) {
        throw new GraphOmittedError();
      }
      postProgress({ kind: "checking", states: progress.statistics.distinctStates });
    },
  });
  const isGraphOmitted = options.isSearchShown && result.distinctStates > MOST_GRAPH_STATES;
  return {
    result,
    graphs: isGraphOmitted ? [] : graphs,
    graphNote: isGraphOmitted ? MANY_STATES_NOTE : undefined,
  };
};

interface HeldExport {
  heldExport: number;
  reason: string;
}

const getCheckResult = async (
  request: RunRequest,
  heldExports: ReadonlyMap<number, string>,
): Promise<RunResult | HeldExport> => {
  if (request.typescript.source.trim() === "") {
    return getUncheckedResult("The program is empty.");
  }
  const run = await getRun(request, heldExports);
  const config = run.spec.config;
  const exportChecks = run.exportTables && { tables: run.exportTables, mark: () => {} };
  const checked = await checkRun(run.spec, { isSearchShown: true, exportChecks })
    .catch((error: unknown) => {
      if (!(error instanceof GraphOmittedError) && !(error instanceof TlaDumpLimitError)) {
        throw error;
      }
      return checkRun(run.spec, { isSearchShown: false, exportChecks }).then((rerun) => ({
        ...rerun,
        graphNote:
          error instanceof TlaDumpLimitError
            ? `The statechart is left out because its states are too long to draw: the first ${error.states.toLocaleString("en-US")} filled the website's budget of ${MOST_GRAPH_LENGTH.toLocaleString("en-US")} characters.`
            : MANY_STATES_NOTE,
      }));
    })
    .catch((error: unknown) => {
      if (
        !(error instanceof TlaHeapBudgetError || error instanceof TlaEndlessLoopError) ||
        error.exportIndex === undefined
      ) {
        throw error;
      }
      return {
        heldExport: error.exportIndex,
        reason: error instanceof TlaEndlessLoopError ? error.reason : HELD_REASON,
      };
    });
  if ("heldExport" in checked) return checked;
  const result = checked.result;
  if (result.failure?.message === STACK_OVERFLOW_MESSAGE) {
    throw new TlaStackLimitError(WORKER_STACK, result.depth);
  }
  if (result.status === "success" && run.uncalledLine !== undefined) {
    return { ...getUncheckedResult(run.uncalledLine), heldLines: run.heldLines };
  }
  if (result.status === "success" && run.spec.exportCounts === undefined)
    return getUncheckedResult(NO_EXPORT_DETAIL);
  const graphs = checked.graphs;
  const trace = result.violation?.trace ?? [];
  const lastStep = trace.at(-1);
  const getDefinitionLine = (name: string | undefined) =>
    run.shown?.definitions.find((definition) => definition.name === name)?.location.line;
  const variableLine = run.shown?.variables.at(0)?.location.line;
  const violatedLine = getDefinitionLine(
    result.status === "deadlock"
      ? (/\bNEXT\s+(\w+)/.exec(config)?.[1] ?? "Next")
      : result.violation?.name,
  );
  const actionLine = / line (\d+), col/.exec(lastStep?.label ?? "")?.[1];
  const initLine = getDefinitionLine(/\bINIT\s+(\w+)/.exec(config)?.[1] ?? "Init");
  const getLine = (call: string | undefined) =>
    call === undefined ? initLine : getDefinitionLine(getCallName(call));
  const thrown = THROWN.exec(result.failure?.message ?? "")?.[1];
  return {
    status: result.status === "success" ? "passed" : "failed",
    title:
      thrown !== undefined
        ? "The program threw an error"
        : result.status === "error"
          ? UNFINISHED_TITLE
          : getTitle(result),
    detail:
      thrown !== undefined
        ? thrown.replaceAll(/\\(["\\])/g, "$1")
        : result.status === "error"
          ? result.failure?.message
          : result.status === "success" && !CHECKED_SECTION.test(config)
            ? NO_INVARIANT_DETAIL
            : undefined,
    activeLine:
      lastStep?.label === undefined ? initLine : actionLine ? Number(actionLine) : undefined,
    search:
      graphs.length > 0
        ? getSearch(graphs[0], lastStep && getStateText(lastStep.state), getLine)
        : trace.length > 0
          ? getTraceSearch(
              trace.map((step) => ({
                call: step.action,
                variables: getStateVariables(step.state),
              })),
              getLine,
            )
          : undefined,
    graphNote: checked.graphNote,
    heldLines: run.heldLines,
    notes: [
      ...(lastStep === undefined || variableLine === undefined || checked.graphNote === undefined
        ? []
        : [getNote(variableLine, getStateText(lastStep.state), "neutral")]),
      ...(lastStep === undefined || violatedLine === undefined
        ? []
        : [
            getNote(violatedLine, result.status === "deadlock" ? "deadlock" : "violated", "danger"),
          ]),
    ],
  };
};

const getHeldResult = async (request: RunRequest) => {
  let heldExports = new Map<number, string>();
  for (;;) {
    const result = await getCheckResult(request, heldExports);
    if (!("heldExport" in result)) return result;
    heldExports = new Map([...heldExports, [result.heldExport, result.reason]]);
  }
};

// The stack that a browser gives its worker, about half of Node's, whose size it doesn't tell.
const WORKER_STACK = "the browser worker's stack";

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
      tla: loaded.highlight(compilation.tla, "tlaplus"),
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
        : getHeldResult(request)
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
