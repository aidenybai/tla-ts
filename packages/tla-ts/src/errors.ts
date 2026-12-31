import type ts from "@typescript/typescript6";
import type { SourceRange } from "./ast";
import type { Locus } from "./obligations/expression";
import { EXIT_STATUS, getExitCode, setExitCode } from "./exit-codes";
import type { PcalNode } from "./pcal/ast";
import { isError, isErrorNamed } from "./realm-checks";
import type { Value } from "./values";

const getUnexpectedThrowable = (throwableClass: string) =>
  `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a ${throwableClass}\n`;

export const getUnexpectedException = (exceptionClass: string) =>
  `${getUnexpectedThrowable(exceptionClass)}: `;

export const UNEXPECTED_STACK_OVERFLOW = `${getUnexpectedThrowable("java.lang.StackOverflowError")}java.lang.StackOverflowError`;

export const UNEXPECTED_EXCEPTION = getUnexpectedException("java.lang.RuntimeException");

export const UNEXPECTED_EVAL_EXCEPTION = getUnexpectedException("tlc2.tool.EvalException");

export const WRONG_INVOCATION_EXCEPTION = getUnexpectedException("util.WrongInvocationException");

export const FILE_NOT_FOUND_EXCEPTION = getUnexpectedException("java.io.FileNotFoundException");

const ENGINE_OVERFLOW = "Maximum call stack size exceeded";

// V8 words a stack overflow without the period that Bun's JavaScriptCore ends it with, and fails with a SyntaxError where it compiles a regular expression.
export const isStackOverflow = (error: unknown) =>
  (isErrorNamed(error, "RangeError") &&
    (error.message === ENGINE_OVERFLOW || error.message === `${ENGINE_OVERFLOW}.`)) ||
  (isErrorNamed(error, "SyntaxError") &&
    (error.message.endsWith(": Stack overflow") || error.message.endsWith(`: ${ENGINE_OVERFLOW}`)));

export const getErrorCode = (error: unknown) =>
  isError(error) && "code" in error ? String(error.code) : undefined;

export class TlaError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "TlaError";
  }
}

export interface SyntaxFailure {
  reason: string;
  line: number;
  column: number;
  isEnd: boolean;
  proof?: { stop: { line: number; column: number }; exception: string; printed: string };
}

export interface SanyError {
  location: string;
  message: string;
}

// SANY drops an error it already has only when the codes match too, so two errors can share text.
export interface CodedSanyError extends SanyError {
  code?: string;
}

interface SanyReport {
  errors: SanyError[];
  warnings: SanyError[];
  isFatal: boolean;
  parseError?: string;
}

export class TlaSyntaxError extends TlaError {
  failure: SyntaxFailure | undefined;
  sany: SanyReport | undefined;

  constructor(message: string, cause?: unknown, failure?: SyntaxFailure, sany?: SanyReport) {
    super(message, cause);
    this.name = "TlaSyntaxError";
    this.failure = failure;
    this.sany = sany;
  }
}

export class TlaSanyFatalError extends TlaSyntaxError {
  location: string | undefined;
  parseError: string | undefined;

  constructor(message: string, location: string | undefined, parseError?: string) {
    super(message);
    this.location = location;
    this.parseError = parseError;
  }
}

export class TlaMissingModuleError extends TlaSanyFatalError {
  constructor(name: string, importer: string | undefined, location: string | undefined) {
    super(`Cannot find source file for module ${name} imported in module ${importer}.`, location);
  }
}

interface SanyErrorOptions {
  isFatal?: boolean;
  parseError?: string;
  warnings?: SanyError[];
}

export const createSanyError = (errors: SanyError[], options: SanyErrorOptions = {}) =>
  new TlaSyntaxError(
    errors.map((error) => `${error.location}\n\n${error.message}`).join("\n\n"),
    undefined,
    undefined,
    {
      errors,
      warnings: options.warnings ?? [],
      isFatal: options.isFatal ?? false,
      parseError: options.parseError,
    },
  );

export const createMissingModuleError = (name: string, importer: string | undefined) =>
  createSanyError(
    [
      {
        location: `In module ${importer}`,
        message: `Cannot find source file for module ${name} imported in module ${importer}.`,
      },
    ],
    { isFatal: true },
  );

export const formatSanyWarnings = (warnings: SanyError[]) =>
  `*** Warnings: ${warnings.length}\n\n${warnings.map((warning) => `${warning.location}\n\n${warning.message}\n\n\n`).join("\n")}`;

export const formatRange = (range: SourceRange) =>
  `line ${range.start.line}, col ${range.start.column} to line ${range.end.line}, col ${range.end.column} of module ${range.module}`;

export const createSemanticError = (message: string, range: SourceRange) =>
  createSanyError([{ location: formatRange(range), message }]);

export class TlaConfigError extends TlaError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "TlaConfigError";
  }
}

export class TlaEvaluationError extends TlaError {
  declare unsortedSet?: object;

  constructor(message: string | (() => string), cause?: unknown) {
    super(typeof message === "string" ? message : "", cause);
    this.name = "TlaEvaluationError";
    if (typeof message === "string") return;
    Object.defineProperty(this, "message", {
      configurable: true,
      get: () => {
        const text = message();
        Object.defineProperty(this, "message", { value: text, writable: true, configurable: true });
        return text;
      },
    });
  }

  formatMessage() {
    void this.message;
  }
}

export class TlaStoppedAttemptError extends TlaError {
  constructor() {
    super("");
    this.name = "TlaStoppedAttemptError";
  }
}

export class TlaLeftExpansionError extends TlaError {
  constructor() {
    super("");
    this.name = "TlaLeftExpansionError";
  }
}

export class TlaOutOfMemoryError extends TlaError {
  // OutOfMemoryError#getMessage, which TLC prints for a failed initial predicate and as a FingerprintException's reason.
  constructor(
    message: "Java heap space" | "Requested array size exceeds VM limit" = "Java heap space",
  ) {
    super(message);
    this.name = "TlaOutOfMemoryError";
  }
}

export class TlaArrayLimitError extends TlaOutOfMemoryError {
  readonly length: number;
  readonly most: number;

  constructor(
    length: number,
    most: number,
    message?: "Java heap space" | "Requested array size exceeds VM limit",
  ) {
    super(message);
    this.length = length;
    this.most = most;
  }
}

export const isVirtualMachineError = (error: unknown) =>
  isStackOverflow(error) || error instanceof TlaOutOfMemoryError;

export const STACK_OVERFLOW_MESSAGE =
  "This was a Java StackOverflowError. It was probably the result\nof an incorrect recursive function definition that caused TLC to enter\nan infinite loop when trying to compute the function or its application\nto an element in its putative domain.";

export class TlaStackOverflowError extends TlaEvaluationError {
  constructor() {
    super(STACK_OVERFLOW_MESSAGE);
  }
}

export const createStackOverflowError = () =>
  setExitCode(new TlaStackOverflowError(), EXIT_STATUS.error);

export const createUnexpectedError = (message: string) =>
  setExitCode(new TlaEvaluationError(`${UNEXPECTED_EXCEPTION}${message}`), EXIT_STATUS.error);

export class TlaStackLimitError extends TlaError {
  constructor(stack: number | string, depth?: number) {
    super(
      `tla-ts can't check this program within the stack: its check overflowed ${typeof stack === "number" ? `its ${stack} MB stack` : stack}${depth === undefined ? "" : ` at depth ${depth}`}`,
    );
    this.name = "TlaStackLimitError";
  }
}

export class TlaEvalSourceError extends TlaError {
  key: Value | undefined;

  constructor(message: string, key: Value | undefined) {
    super(message);
    this.name = "TlaEvalSourceError";
    this.key = key;
  }
}

export class TlaHeapLimitError extends TlaError {
  constructor(heapMb: number) {
    super(`tla-ts can't check this program within Node's default heap of ${heapMb} MB`);
    this.name = "TlaHeapLimitError";
  }
}

export class TlaHeapBudgetError extends TlaError {
  exportIndex: number | undefined = undefined;

  constructor(budget: number) {
    super(`tla-ts can't check this program within ${budget} heap objects and environments`);
    this.name = "TlaHeapBudgetError";
  }
}

export class TlaEndlessLoopError extends TlaError {
  exportIndex: number | undefined = undefined;
  readonly reason: string;

  constructor(place: string) {
    const reason = `the loop on ${place} repeats the same turn and only adds to an array, until Node throws or runs out of memory`;
    super(`tla-ts can't finish a call: ${reason}`);
    this.name = "TlaEndlessLoopError";
    this.reason = reason;
  }
}

export class TlaSequenceLimitError extends TlaError {
  constructor(length: number, most: number) {
    super(
      `tla-ts can't hold a sequence of ${length === Infinity ? "more than 1e308" : length} elements, which holds at most ${most}`,
    );
    this.name = "TlaSequenceLimitError";
  }
}

export class TlaStoreLimitError extends TlaError {
  constructor(limit: number, states: number) {
    super(
      `tla-ts can't check this program within ${limit} stored values: its search passed them at ${states} distinct states`,
    );
    this.name = "TlaStoreLimitError";
  }
}

export class TlaDumpLimitError extends TlaError {
  states: number;

  constructor(limit: number, states: number) {
    super(
      `tla-ts can't dump a state graph within ${limit} characters: its dump passed them at ${states} states`,
    );
    this.name = "TlaDumpLimitError";
    this.states = states;
  }
}

export class TlaDumpSizeError extends TlaError {
  constructor(limit: number) {
    super(`tla-ts can't write a dump longer than ${limit} bytes`);
    this.name = "TlaDumpSizeError";
  }
}

export class TlaUncodedError extends TlaEvaluationError {}

export class TlaHeadedError extends TlaEvaluationError {
  messageCode: number;
  headline: string;
  inner: TlaEvaluationError;

  constructor(messageCode: number, headline: string, inner: TlaEvaluationError) {
    super(`${headline}\n${inner.message}`, inner);
    this.messageCode = messageCode;
    this.headline = headline;
    this.inner = inner;
  }
}

export class TlaJavaLimitError extends TlaEvaluationError {
  readonly limit: TlaArrayLimitError;

  constructor(message: string, limit: TlaArrayLimitError) {
    super(message);
    this.limit = limit;
  }
}

export const findArrayLimit = (error: unknown): TlaArrayLimitError | undefined => {
  if (error instanceof TlaArrayLimitError) return error;
  if (error instanceof TlaJavaLimitError) return error.limit;
  return error instanceof TlaHeadedError ? findArrayLimit(error.inner) : undefined;
};

export const toProgramError = <Caught>(
  error: Caught,
  runtimeModules: ReadonlySet<string>,
): Caught | TlaSequenceLimitError => {
  const limit = runtimeModules.size === 0 ? undefined : findArrayLimit(error);
  return limit === undefined ? error : new TlaSequenceLimitError(limit.length, limit.most);
};

export class TlaBoundValueError extends TlaEvaluationError {}

export class TlaIncompleteSuccessorError extends TlaEvaluationError {
  state: (Value | undefined)[];
  action: string | undefined;
  variables: string[];

  constructor(
    message: string,
    state: (Value | undefined)[],
    action: string | undefined,
    variables: string[],
  ) {
    super(message);
    this.state = state;
    this.action = action;
    this.variables = variables;
  }
}

export class TlaUnassignedError extends TlaEvaluationError {
  variable: string;

  constructor(message: string, variable: string) {
    super(message);
    this.variable = variable;
  }
}

export class TlaModuleError extends TlaEvaluationError {
  exitCode: number;

  constructor(message: string | (() => string), exitCode: number = EXIT_STATUS.error) {
    super(message);
    this.exitCode = exitCode;
  }
}

export class TlaNullPointerError extends TlaEvaluationError {}

export class TlaAssertionError extends TlaModuleError {
  isStringMessage: boolean;

  constructor(message: string, isStringMessage: boolean) {
    super(message, EXIT_STATUS.assertViolation);
    this.isStringMessage = isStringMessage;
  }
}

export class TlaCounterProofError extends TlaError {
  constructor() {
    super(
      "tla-ts found a fault with a counter unknown that no real state has. Please report this program at https://github.com/aidenybai/tla-ts/issues",
    );
    this.name = "TlaCounterProofError";
  }
}

export class TlaStoredTimeError extends TlaEvaluationError {
  constructor(action: string | undefined, times: readonly string[], isFair: boolean) {
    const name = action ?? "a step";
    const cause =
      times.length === 0
        ? "the time at which it runs"
        : `the stored ${times.length === 1 ? "time" : "times"} ${times.join(" and ")}`;
    super(
      `tla-ts can't ${isFair ? "tell whether" : "rule out a deadlock, because it can't tell whether"} ${name} can always run: it depends on ${cause}`,
    );
    this.name = "TlaStoredTimeError";
  }
}

export class TlaMissingStepError extends TlaError {
  constructor(operator: string) {
    super(
      `tla-ts can't find ${operator} in a step it runs again. Please report this program at https://github.com/aidenybai/tla-ts/issues`,
    );
    this.name = "TlaMissingStepError";
  }
}

export class TlaNativeDifferenceError extends TlaError {
  constructor(message: string) {
    super(message);
    this.name = "TlaNativeDifferenceError";
  }
}

export class TlaStepEngineFallback extends TlaError {
  constructor(message: string) {
    super(message);
    this.name = "TlaStepEngineFallback";
  }
}

export class TlaStepEngineSuspensionError extends TlaError {
  constructor(operator: string) {
    super(`The step engine would run ${operator}, which can suspend, as if it can't`);
    this.name = "TlaStepEngineSuspensionError";
  }
}

export class TlaStepEngineDifferenceError extends TlaError {
  constructor(message: string) {
    super(message);
    this.name = "TlaStepEngineDifferenceError";
  }
}

export class TlaWithheldValueError extends TlaError {
  definition: string;

  constructor(definition: string) {
    super(
      `tla-ts didn't send the startup value of ${definition} to the workers, and a worker read it`,
    );
    this.name = "TlaWithheldValueError";
    this.definition = definition;
  }
}

export class TlaFeatureUnsupportedError extends TlaEvaluationError {
  constructor(message: string) {
    super(message);
    setExitCode(this, EXIT_STATUS.error);
  }
}

export class TlaEndOfInputError extends TlaUncodedError {
  constructor() {
    super(
      "PickSuccessor reached the end of standard input without an answer whether to extend the behavior.",
    );
  }
}

export class TlaCorruptTraceError extends TlaUncodedError {}

export class TlaMissingCheckpointError extends TlaEvaluationError {
  constructor(directory: string) {
    super(`The directory ${directory} holds no checkpoint to recover from.`);
    setExitCode(this, EXIT_STATUS.error);
  }
}

export class TlaAliasFormatError extends TlaEvaluationError {}

export const isTraceStateFailure = (error: unknown): error is TlaEvaluationError =>
  error instanceof TlaEvaluationError && !(error instanceof TlaAliasFormatError);

export const getTracePrintFailure = (error: unknown) => {
  // Deviation from TLC: it reports an overflow while it prints a trace as "TLC threw an unexpected exception" with a Java stack trace.
  if (isStackOverflow(error)) return STACK_OVERFLOW_MESSAGE;
  if (error instanceof RangeError && error.message === "Invalid string length") {
    return "tla-ts can't print the rest of the trace: the text of its next state passes V8's maximum string length of 2^29 - 24 characters";
  }
  if (!(error instanceof TlaAliasFormatError)) throw error;
  return error.message;
};

export class TlaSetBoundError extends TlaEvaluationError {}

export class TlaFileError extends TlaEvaluationError {
  path: string;
  code: string;
  reason: string;

  constructor(path: string, code: string, reason: string) {
    super(`${path} (${reason})`);
    this.path = path;
    this.code = code;
    this.reason = reason;
  }
}

export const TOO_MANY_STATES_MESSAGE =
  "Too many possible next states for the last state in the trace.";

export class TlaTooManyStatesError extends TlaEvaluationError {
  constructor() {
    super(TOO_MANY_STATES_MESSAGE);
  }
}

export class TlaWarningAsError extends TlaEvaluationError {
  code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export class TlaIllegalStateError extends TlaEvaluationError {
  state: (Value | undefined)[];

  constructor(state: (Value | undefined)[]) {
    super("current state is not a legal state");
    this.state = state;
  }
}

interface TlapmReport {
  failure?: string;
  exception?: string;
  locus?: Locus;
}

export class TlaProofError extends TlaError {
  failure: string | undefined;
  exception: string;
  locus: Locus | undefined;

  constructor(message: string, report: TlapmReport = {}) {
    super(message);
    this.locus = report.locus;
    this.name = "TlaProofError";
    this.failure = report.exception === undefined ? (report.failure ?? message) : undefined;
    this.exception = report.exception ?? `Failure(${JSON.stringify(this.failure)})`;
  }
}

export class TlapmBugError extends TlaProofError {
  constructor(exception = "Assert_failure") {
    super("Oops, this seems to be a bug in TLAPM.", { exception });
  }
}

export class TlaProverError extends TlaError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "TlaProverError";
  }
}

export class TlaMethodError extends TlaProverError {
  readonly locus: Locus | undefined;

  constructor(message: string, locus: Locus | undefined) {
    super(message);
    this.name = "TlaMethodError";
    this.locus = locus;
  }
}

export class TlaMissingBackendError extends TlaError {
  constructor(message: string) {
    super(message);
    this.name = "TlaMissingBackendError";
  }
}

/** Raised for a recorded trace that can't be read, or that names what the spec doesn't have. */
export class TlaTraceError extends TlaError {
  constructor(message: string) {
    super(message);
    this.name = "TlaTraceError";
  }
}

export class TlaUnsupportedError extends TlaError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "TlaUnsupportedError";
  }
}

export class TlaJavaException extends TlaUnsupportedError {
  unwound: string;

  constructor(message: string, unwound: string) {
    super(message);
    this.name = "TlaJavaException";
    this.unwound = unwound;
  }
}

export const getErrorExitCode = (error: TlaError) =>
  getExitCode(error) ??
  (error instanceof TlaSyntaxError
    ? EXIT_STATUS.specParseError
    : error instanceof TlaConfigError
      ? EXIT_STATUS.configParseError
      : error instanceof TlaEvaluationError
        ? EXIT_STATUS.specEvaluationFailure
        : EXIT_STATUS.error);

export class PcalError extends TlaError {
  node: PcalNode | undefined;

  constructor(message: string, node?: PcalNode) {
    super(message);
    this.name = "PcalError";
    this.node = node;
  }
}

export class PcalRuntimeError extends TlaError {
  constructor(message: string) {
    super(message);
    this.name = "PcalRuntimeError";
  }
}

export class PcalBugError extends TlaError {
  constructor(message: string) {
    super(
      `You have discovered a bug in pcal.trans.\nSend the following information and the\ninput file to the current maintainer(s).\n\n -- ${message}.`,
    );
    this.name = "PcalBugError";
  }
}

export class TlaTypeScriptError extends TlaError {
  constructor(message: string, node?: ts.Node, start = node?.getStart() ?? 0) {
    const sourceFile = node?.getSourceFile();
    const position = sourceFile?.getLineAndCharacterOfPosition(start);
    super(
      sourceFile === undefined || position === undefined
        ? message
        : `${sourceFile.fileName}:${position.line + 1}:${position.character + 1} ${message}`,
    );
    this.name = "TlaTypeScriptError";
  }
}

export class TlaTakenNameError extends TlaTypeScriptError {
  taken: string;

  constructor(taken: string, reason: string) {
    super(`tla-ts can't name ${taken} in TLA+, which ${reason}`);
    this.name = "TlaTypeScriptError";
    this.taken = taken;
  }
}

export class TlaExportedLawError extends TlaTypeScriptError {
  constructor(name: string, node: ts.Node) {
    super(`tla-ts can't translate the law ${name}`, node);
    this.name = "TlaTypeScriptError";
  }
}

export class TlaUnsettledCheckError extends TlaTypeScriptError {
  constructor(name: string, node: ts.Node) {
    super(
      `tla-ts can't tell whether ${name} is an invariant: it may return false, and its return type may be a boolean but needn't be. Give it the return type boolean to prove that it holds, or another type to leave it out of the proof`,
      node,
    );
    this.name = "TlaTypeScriptError";
  }
}

export class TlaComparisonError extends TlaTypeScriptError {
  constructor(message: string, node?: ts.Node) {
    super(message, node);
    this.name = "TlaComparisonError";
    setExitCode(this, EXIT_STATUS.specEvaluationFailure);
  }
}

export class TlaStrippingError extends TlaTypeScriptError {
  code: string;
  reason: string;
  fileName: string;
  start: number;
  end: number;
  constructor(code: string, reason: string, node: ts.Node, start: number, end: number) {
    super(`SyntaxError [${code}]: ${reason}`, node);
    this.name = "TlaStrippingError";
    this.code = code;
    this.reason = reason;
    this.fileName = node.getSourceFile().fileName;
    this.start = start;
    this.end = end;
  }
}

export interface TypelessModule {
  path: string;
  manifest: string;
}

export class TlaLinkError extends TlaTypeScriptError {
  stderr: string;
  typelessModules: readonly TypelessModule[];
  constructor(message: string, stderr: string, typelessModules: readonly TypelessModule[]) {
    super(message);
    this.name = "TlaLinkError";
    this.stderr = stderr;
    this.typelessModules = typelessModules;
  }
}

export class TlaCommonJsLoadError extends TlaTypeScriptError {
  constructor(message: string) {
    super(message);
    this.name = "TlaCommonJsLoadError";
  }
}

export class TlaGraphError extends TlaError {
  constructor(message: string) {
    super(message);
    this.name = "TlaGraphError";
  }
}

export class TlaInvariantError extends TlaError {
  constructor(message: string) {
    super(message);
    this.name = "TlaInvariantError";
  }
}
