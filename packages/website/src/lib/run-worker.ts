import { check, formatValue, TlaError, type CheckResult, type Value } from "tla";
import {
  isStackOverflow,
  STACK_OVERFLOW_MESSAGE,
  TlaDumpLimitError,
  TlaHeapBudgetError,
  TlaStackLimitError,
  TlaStackOverflowError,
} from "../../../tla-ts/src/errors";
import type { ExportChecks } from "../../../tla-ts/src/runtime";
import type { JsTlaHost } from "../../../tla-ts/src/typescript/spec/prepare";
import { checkCodeLength } from "./code-length";
import type { CompileRequest, CompileResponse, JsTlaRequest, JsTlaResponse } from "./js-tla-worker";
import { getErrorResult } from "./run-error";
import { getCallName, getSearch, type Search } from "./search";

export interface RunRequest {
  typescript: CompileRequest;
}

export interface LineNote {
  line: number;
  text: string;
  tone: "neutral" | "danger";
}

export interface RunResult {
  isPassed: boolean;
  title: string;
  activeLine: number | undefined;
  notes: LineNote[];
  search?: Search;
  graphOmittedPast?: number;
  heldLines?: string[];
}

const MOST_GRAPH_STATES = 500;

const MOST_GRAPH_LENGTH = 10_000_000;

const MOST_STORED_VALUES = 50_000_000;

const MOST_HEAP_OBJECTS = 3_000_000;

const HELD_REASON = `its check ran out of the website's budget of ${MOST_HEAP_OBJECTS} heap objects and environments`;

class GraphOmittedError extends Error {}

const getTitle = (result: CheckResult) => {
  const name = result.violation?.name;
  return {
    success: "No error found",
    error: result.failure?.message ?? "Error",
    "assumption-violation":
      result.violation?.message === undefined
        ? `Assumption ${name} is false`
        : `Evaluating assumption ${name} failed.\n${result.violation.message}`,
    "invariant-violation": `Invariant ${name} violated`,
    "property-violation": `Property ${name} violated`,
    "liveness-violation": `Property ${name} violated`,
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

const getStateText = (state: Record<string, Value>) =>
  Object.entries(state)
    .map((entry) => `${entry[0]} = ${formatValue(entry[1])}`)
    .join(", ");

const host: Promise<JsTlaHost> = fetch(
  new URL(`${import.meta.env.BASE_URL}js-tla-host.json`, import.meta.url),
).then((response) => response.json());
const jsTla = Promise.all([
  import("./js-tla"),
  import("virtual:typescript-libraries"),
  import("virtual:package-files"),
  import("../../../tla-ts/src/typescript/program"),
  import("../../../tla-ts/src/typescript/spec/api"),
  import("../../../tla-ts/src/typescript/spec/prepare"),
  import("../../../tla-ts/src/typescript/spec/frame"),
]).then(async (entry) => ({
  library: entry[3].createLibrary(entry[1].default),
  files: entry[2].default,
  runtime: entry[5].prepareHostRuntime(await host),
  compile: entry[4].compileJsTla,
  getCompilation: entry[0].getJsTlaCompilation,
  getExportLines: entry[6].getExportLines,
}));

const getRun = async (request: RunRequest, heldExports: ReadonlyMap<number, string>) => {
  const loaded = await jsTla;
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
    heldLines: spec.notes.filter((note) => note.endsWith(`: ${HELD_REASON}`)),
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
      if (
        options.isSearchShown &&
        progress.kind === "progress" &&
        progress.statistics.distinctStates > MOST_GRAPH_STATES
      ) {
        throw new GraphOmittedError();
      }
    },
  });
  const isGraphOmitted = options.isSearchShown && result.distinctStates > MOST_GRAPH_STATES;
  return {
    result,
    graphs: isGraphOmitted ? [] : graphs,
    omittedPast: isGraphOmitted ? MOST_GRAPH_STATES : undefined,
  };
};

const getCheckResult = async (
  request: RunRequest,
  heldExports: ReadonlyMap<number, string>,
): Promise<RunResult | number> => {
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
        omittedPast: error instanceof TlaDumpLimitError ? error.states : MOST_GRAPH_STATES,
      }));
    })
    .catch((error: unknown) => {
      if (!(error instanceof TlaHeapBudgetError) || error.exportIndex === undefined) throw error;
      return error.exportIndex;
    });
  if (typeof checked === "number") return checked;
  const result = checked.result;
  if (result.failure?.message === STACK_OVERFLOW_MESSAGE) {
    throw new TlaStackLimitError(WORKER_STACK, result.depth);
  }
  if (result.status === "success" && run.uncalledLine !== undefined) {
    return { ...getErrorResult(run.uncalledLine), heldLines: run.heldLines };
  }
  const graphs = checked.graphs;
  const lastStep = result.violation?.trace.at(-1);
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
  return {
    isPassed: result.status === "success",
    title: getTitle(result),
    activeLine:
      lastStep?.label === undefined ? initLine : actionLine ? Number(actionLine) : undefined,
    search:
      graphs.length > 0
        ? getSearch(graphs[0], lastStep && getStateText(lastStep.state), (call) =>
            call === undefined ? initLine : getDefinitionLine(getCallName(call)),
          )
        : undefined,
    graphOmittedPast: checked.omittedPast,
    heldLines: run.heldLines,
    notes: [
      ...(lastStep === undefined || variableLine === undefined || checked.omittedPast === undefined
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
    if (typeof result !== "number") return result;
    heldExports = new Map([...heldExports, [result, HELD_REASON]]);
  }
};

// The stack that a browser gives its worker, about half of Node's, whose size it doesn't tell.
const WORKER_STACK = "the browser worker's stack";

const getErrorMessage = (error: unknown) =>
  isStackOverflow(error) || error instanceof TlaStackOverflowError
    ? new TlaStackLimitError(WORKER_STACK).message
    : error instanceof TlaError
      ? error.message
      : `tla-ts failed: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`;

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
    return { ...response, kind: "compiled", compilation };
  } catch (error) {
    return { ...response, kind: "failed", error: getErrorMessage(error) };
  }
};

self.onmessage = async (event: MessageEvent<JsTlaRequest>) => {
  const request = event.data;
  if ("compile" in request) {
    self.postMessage({
      compiled: await getCompiled(request.compile),
    });
    return;
  }
  try {
    self.postMessage(await getHeldResult(request));
  } catch (error) {
    self.postMessage(getErrorResult(getErrorMessage(error)));
  }
};

self.addEventListener("unhandledrejection", (event) => {
  self.postMessage({ failed: getErrorMessage(event.reason) } satisfies JsTlaResponse);
});
