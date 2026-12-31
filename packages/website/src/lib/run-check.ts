import {
  STACK_OVERFLOW_MESSAGE,
  TlaDumpLimitError,
  TlaEndlessLoopError,
  TlaHeapBudgetError,
  TlaStackLimitError,
} from "../../../tla-ts/src/errors";
import type { CheckResult, WaitingLimit } from "../../../tla-ts/src/check";
import { getUnmetLaws } from "../../../tla-ts/src/contracts/lowered-tags";
import { check } from "../../../tla-ts/src/parallel";
import type { ExportChecks } from "../../../tla-ts/src/runtime";
import type { Library } from "../../../tla-ts/src/typescript/program";
import type { compileJsTla } from "../../../tla-ts/src/typescript/spec/api";
import { SKIPPED_EXPORT } from "../../../tla-ts/src/typescript/spec/export-lines";
import type { getExportLines } from "../../../tla-ts/src/typescript/spec/frame";
import type { JsTlaRuntime } from "../../../tla-ts/src/typescript/spec/prepare";
import { formatValue, type Value } from "../../../tla-ts/src/values";
import { checkCodeLength } from "./code-length";
import type { CompileRequest } from "./js-tla-worker";
import { UNFINISHED_TITLE } from "./run-error";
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
  skippedLines?: string[];
}

export type RunProgress = { kind: "compiling" } | { kind: "checking"; states: number | undefined };

export interface Checker {
  compile: typeof compileJsTla;
  getExportLines: typeof getExportLines;
  runtime: JsTlaRuntime;
  library: Library;
  files: ReadonlyMap<string, string>;
}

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

const SKIPPED_NOTE = /^tla-ts (?:calls|renders) (?:no|none of) /;

const CHECKED_SECTION = /^(?:INVARIANTS?|PROPERTY|PROPERTIES|POSTCONDITIONS?)\b/m;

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
    "invariant-violation": `Invariant ${name} is violated`,
    "property-violation": `Property ${name} is violated`,
    "liveness-violation": `Property ${name} is violated`,
    "postcondition-violation": `Postcondition ${name} is false`,
    "periodic-violation": "Periodic is false",
    "trace-mismatch": "The spec doesn't allow the trace",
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

const PARTLY_CHECKED_TITLE = "Not everything was checked";

const getUncheckedResult = (detail: string, title = "Nothing to check"): RunResult => ({
  status: "unchecked",
  title,
  detail,
  activeLine: undefined,
  notes: [],
});

// The stack that a browser gives its worker, about half of Node's, whose size it doesn't tell.
export const WORKER_STACK = "the browser worker's stack";

const getRun = (
  request: RunRequest,
  checker: Checker,
  onProgress: (progress: RunProgress) => void,
  heldExports: ReadonlyMap<number, string>,
) => {
  onProgress({ kind: "compiling" });
  const spec = checker.compile(
    { ...request.typescript, files: checker.files },
    checker.runtime,
    { library: checker.library },
    heldExports,
  );
  checkCodeLength(spec.codeLength);
  const fileName = request.typescript.fileName;
  return {
    spec,
    shown: spec.preparedModules.find((prepared) => prepared.name === "ProgramCode")?.module,
    getUncalledLine: (skipped: number) =>
      spec.exportCounts === undefined
        ? undefined
        : checker.getExportLines(
            { ...spec.exportCounts, called: spec.exportCounts.called - skipped },
            fileName.slice(fileName.lastIndexOf("/") + 1),
          ).uncalled,
    exportTables: spec.exportTables,
    skippedNotes: spec.notes.filter((note) => SKIPPED_NOTE.test(note)),
  };
};

const getWaitingLimitText = (limit: WaitingLimit) => {
  switch (limit.kind) {
    case "calls":
      return `It keeps at most ${limit.most} calls waiting at once, and left out more calls of ${limit.names.join(", ")}.`;
    case "states":
      return `It stopped at its limit of ${limit.most} states.`;
    case "claims":
      return `It didn't check ${limit.names.join(", ")}.`;
    case "stop":
      return `It stopped early: ${limit.message}`;
  }
};

const getWaitingText = (limits: readonly WaitingLimit[]) =>
  [
    "The search that runs other functions while a timer or an immediate waits isn't complete.",
    ...limits.map(getWaitingLimitText),
  ].join("\n");

interface CheckRunOptions {
  isSearchShown: boolean;
  exportChecks: ExportChecks | undefined;
  onProgress: (progress: RunProgress) => void;
}

const checkRun = async (spec: ReturnType<typeof getRun>["spec"], options: CheckRunOptions) => {
  const graphs: string[] = [];
  const skippedLines: string[] = [];
  const metLaws = new Set<string>();
  options.onProgress({ kind: "checking", states: undefined });
  const result = await check({
    ...spec,
    maxStoredValues: MOST_STORED_VALUES,
    maxHeapObjects: MOST_HEAP_OBJECTS,
    exportChecks: options.exportChecks,
    onPrint: (text) => {
      if (text.startsWith(`"${SKIPPED_EXPORT}`)) skippedLines.push(text.slice(1, -1));
      console.log(text);
    },
    onLawMet: (name) => metLaws.add(name),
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
      options.onProgress({ kind: "checking", states: progress.statistics.distinctStates });
    },
  });
  const isGraphOmitted = options.isSearchShown && result.distinctStates > MOST_GRAPH_STATES;
  return {
    result,
    skippedLines,
    unmetLaws: getUnmetLaws(spec.assuming, metLaws),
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
  checker: Checker,
  onProgress: (progress: RunProgress) => void,
  heldExports: ReadonlyMap<number, string>,
): Promise<RunResult | HeldExport> => {
  if (request.typescript.source.trim() === "") {
    return getUncheckedResult("The program is empty.");
  }
  const run = getRun(request, checker, onProgress, heldExports);
  const config = run.spec.config;
  const exportChecks = run.exportTables && { tables: run.exportTables, mark: () => {} };
  const checked = await checkRun(run.spec, { isSearchShown: true, exportChecks, onProgress })
    .catch((error: unknown) => {
      if (!(error instanceof GraphOmittedError) && !(error instanceof TlaDumpLimitError)) {
        throw error;
      }
      return checkRun(run.spec, { isSearchShown: false, exportChecks, onProgress }).then(
        (rerun) => ({
          ...rerun,
          graphNote:
            error instanceof TlaDumpLimitError
              ? `The statechart is left out because its states are too long to draw: the first ${error.states.toLocaleString("en-US")} filled the website's budget of ${MOST_GRAPH_LENGTH.toLocaleString("en-US")} characters.`
              : MANY_STATES_NOTE,
        }),
      );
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
  const uncalledLine = run.getUncalledLine(checked.skippedLines.length);
  const skippedLines = [...run.skippedNotes, ...checked.skippedLines];
  if (result.status === "success" && uncalledLine !== undefined) {
    return { ...getUncheckedResult(uncalledLine), skippedLines };
  }
  if (result.status === "success" && checked.unmetLaws.length > 0) {
    return {
      ...getUncheckedResult(
        checked.unmetLaws.map((law) => law.text).join("\n"),
        PARTLY_CHECKED_TITLE,
      ),
      skippedLines,
    };
  }
  if (result.status === "success" && run.spec.exportCounts === undefined)
    return getUncheckedResult(NO_EXPORT_DETAIL);
  const isFoundWaiting = result.waiting !== undefined && result.status !== "success";
  const graph = isFoundWaiting ? undefined : checked.graphs.at(-1);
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
  const initLine = getDefinitionLine(/\bINIT\s+(\w+)/.exec(config)?.[1] ?? "Init");
  const getLine = (call: string | undefined) =>
    call === undefined ? initLine : getDefinitionLine(getCallName(call));
  const thrown = THROWN.exec(result.failure?.message ?? "")?.[1];
  const limits = isFoundWaiting ? [] : (result.waiting?.limits ?? []);
  const isPartlyChecked = limits.length > 0;
  return {
    status: isPartlyChecked ? "unchecked" : result.status === "success" ? "passed" : "failed",
    title:
      thrown !== undefined
        ? "The program threw an error"
        : isPartlyChecked
          ? PARTLY_CHECKED_TITLE
          : result.status === "error"
            ? UNFINISHED_TITLE
            : getTitle(result),
    detail:
      thrown !== undefined
        ? thrown.replaceAll(/\\(["\\])/g, "$1")
        : isPartlyChecked
          ? getWaitingText(limits)
          : result.status === "error"
            ? result.failure?.message
            : result.status === "success" && !CHECKED_SECTION.test(config)
              ? NO_INVARIANT_DETAIL
              : undefined,
    activeLine: getLine(lastStep?.action),
    search:
      graph !== undefined
        ? getSearch(graph, lastStep && getStateText(lastStep.state), getLine)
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
    skippedLines,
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

export const runCheck = async (
  request: RunRequest,
  checker: Checker,
  onProgress: (progress: RunProgress) => void,
): Promise<RunResult> => {
  let heldExports = new Map<number, string>();
  for (;;) {
    const result = await getCheckResult(request, checker, onProgress, heldExports);
    if (!("heldExport" in result)) return result;
    heldExports = new Map([...heldExports, [result.heldExport, result.reason]]);
  }
};
