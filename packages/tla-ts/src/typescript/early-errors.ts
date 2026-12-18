import ts from "@typescript/typescript6";
import { isStackOverflow, TlaTypeScriptError } from "../errors";
import { hasUseStrict, isStrictScope } from "./spec/eval-code";
import { getV8SyntaxError } from "./v8-syntax/parser";

const createRejection = (message: string, node: ts.Node) =>
  new TlaTypeScriptError(`SyntaxError: ${message}`, node);

const rejectLexicalWithBody = (node: ts.Node) => {
  if (
    !ts.isVariableStatement(node) ||
    !ts.isWithStatement(node.parent) ||
    (node.declarationList.flags & ts.NodeFlags.BlockScoped) === 0
  ) {
    return;
  }
  throw createRejection("A declaration can't be the body of a statement", node);
};

const getAssignedTarget = (node: ts.Node) => {
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment
      ? node.left
      : undefined;
  }
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    return node.operator === ts.SyntaxKind.PlusPlusToken ||
      node.operator === ts.SyntaxKind.MinusMinusToken
      ? node.operand
      : undefined;
  }
  return ts.isForInStatement(node) || ts.isForOfStatement(node) ? node.initializer : undefined;
};

const getAssignedTargetMessage = (node: ts.Node) =>
  ts.isBinaryExpression(node)
    ? "Invalid left-hand side in assignment"
    : ts.isPrefixUnaryExpression(node)
      ? "Invalid left-hand side expression in prefix operation"
      : ts.isPostfixUnaryExpression(node)
        ? "Invalid left-hand side expression in postfix operation"
        : "Invalid left-hand side in for-loop";

const getCallAssignment = (node: ts.Node) => {
  let target = getAssignedTarget(node);
  while (target !== undefined && ts.isParenthesizedExpression(target)) target = target.expression;
  return target !== undefined && ts.isCallExpression(target) ? target : undefined;
};

// Deviation from Node: V8 throws a ReferenceError at run time for strict code that assigns to a call.
const rejectCallAssignment = (node: ts.Node) => {
  const call = getCallAssignment(node);
  if (call !== undefined) throw createRejection(getAssignedTargetMessage(node), call);
};

const hasStrictCallAssignment = (node: ts.Node, isOuterStrict: boolean): boolean => {
  const isStrict = isOuterStrict || isStrictScope(node);
  return (
    (isStrict && getCallAssignment(node) !== undefined) ||
    ts.forEachChild(node, (child) => hasStrictCallAssignment(child, isStrict)) === true
  );
};

const getNodeAt = (node: ts.Node, position: number): ts.Node =>
  ts.forEachChild(node, (child) =>
    child.getStart() <= position && position < child.getEnd()
      ? getNodeAt(child, position)
      : undefined,
  ) ?? node;

const SCRIPT_CHECK = `const vm = require("node:vm");
try {
  new vm.Script(require("node:fs").readFileSync(0, "utf8"), { filename: "[stdin]" });
} catch (error) {
  if (!(error instanceof SyntaxError)) throw error;
  console.error(error.stack.split("\\n")[0]);
  console.error("SyntaxError: " + error.message);
  process.exit(1);
}`;

const IS_ACCEPTED = `const { SourceTextModule } = require("node:vm");
const isAccepted = (text) => {
  try {
    new SourceTextModule(text);
    return true;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return false;
  }
};`;

const MODULES_CHECK = `${IS_ACCEPTED}
console.log(JSON.stringify(JSON.parse(require("node:fs").readFileSync(0, "utf8")).map(isAccepted)));`;

const MODULES_WORKER = `${IS_ACCEPTED}
require("node:worker_threads").parentPort.on("message", (request) => {
  let accepted = [];
  try {
    accepted = request.texts.map(isAccepted);
  } catch {}
  request.port.postMessage(accepted);
  Atomics.store(request.done, 0, 1);
  Atomics.notify(request.done, 0);
});`;

const isScriptFile = (sourceFile: ts.SourceFile) =>
  sourceFile.impliedNodeFormat !== ts.ModuleKind.ESNext && !ts.isExternalModule(sourceFile);

const VM_ACCEPTED_SCRIPTS = new WeakSet<ts.SourceFile>();

export const markVmAcceptedScript = (sourceFile: ts.SourceFile) => {
  VM_ACCEPTED_SCRIPTS.add(sourceFile);
};

// Bun's vm parses with JavaScriptCore, so under Bun a Node on the path parses the file.
const getNodeParse = (sourceFile: ts.SourceFile, isScript = isScriptFile(sourceFile)) => {
  const host = globalThis.process;
  const vm = host?.getBuiltinModule?.("node:vm");
  if (vm === undefined) return undefined;
  const isBun = host.versions.bun !== undefined;
  if (isScript && !isBun) {
    if (VM_ACCEPTED_SCRIPTS.has(sourceFile)) return { error: undefined };
    try {
      new vm.Script(sourceFile.text, { filename: sourceFile.fileName });
      return { error: undefined };
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      const line = /:(\d+)$/.exec(error.stack?.split("\n")[0] ?? "")?.[1];
      return { error: { message: error.message, line: Number(line ?? 1), arrow: undefined } };
    }
  }
  const run = host
    .getBuiltinModule("node:child_process")
    .spawnSync(
      isBun ? "node" : host.execPath,
      isScript ? ["-e", SCRIPT_CHECK] : ["--input-type=module", "--check"],
      { input: sourceFile.text, encoding: "utf8" },
    );
  if (run.error !== undefined) return undefined;
  if (run.status === 0) return { error: undefined };
  const lines = run.stderr.split("\n");
  const message = lines.find((line) => line.startsWith("SyntaxError: "));
  const line = /:(\d+)$/.exec(lines.find((inner) => /:\d+$/.test(inner)) ?? "")?.[1];
  return message === undefined
    ? undefined
    : {
        error: {
          message: message.slice("SyntaxError: ".length),
          line: Number(line ?? 1),
          arrow: lines[3] === "" && lines[4] === message ? lines.slice(1, 3).join("\n") : undefined,
        },
      };
};

export const getModuleSyntaxError = (path: string, text: string) =>
  getNodeParse(
    ts.createSourceFile(
      path,
      text,
      { languageVersion: ts.ScriptTarget.ESNext, impliedNodeFormat: ts.ModuleKind.ESNext },
      false,
      ts.ScriptKind.JS,
    ),
  )?.error;

export const createModulesParser = () => {
  const host = globalThis.process;
  const threads = host?.getBuiltinModule?.("node:worker_threads");
  if (threads === undefined || host.versions.bun !== undefined) return undefined;
  let worker: InstanceType<typeof threads.Worker> | undefined;
  const getWorker = () => {
    if (worker !== undefined) return worker;
    worker = new threads.Worker(MODULES_WORKER, {
      eval: true,
      execArgv: ["--experimental-vm-modules", "--no-warnings"],
    });
    worker.unref();
    return worker;
  };
  return {
    parse: (texts: readonly string[]) => {
      const channel = new threads.MessageChannel();
      const done = new Int32Array(new SharedArrayBuffer(4));
      getWorker().postMessage({ texts, port: channel.port2, done }, [channel.port2]);
      Atomics.wait(done, 0, 0);
      const accepted: boolean[] = threads.receiveMessageOnPort(channel.port1)?.message ?? [];
      channel.port1.close();
      return accepted;
    },
    close: () => void worker?.terminate(),
  };
};

const PORTED_PARSE_MAX_LENGTH = 65_536;

export const getNodeParses = (
  sourceFiles: readonly ts.SourceFile[],
  parser: ReturnType<typeof createModulesParser>,
) => {
  const host = globalThis.process;
  const modules: ts.SourceFile[] = [];
  const portedAccepted = new Set<ts.SourceFile>();
  for (let index = 0; index < sourceFiles.length; index++) {
    const sourceFile = sourceFiles[index];
    if (isScriptFile(sourceFile)) continue;
    if (
      sourceFile.text.length <= PORTED_PARSE_MAX_LENGTH &&
      !hasPortedEarlyError(sourceFile.text)
    ) {
      portedAccepted.add(sourceFile);
    } else {
      modules.push(sourceFile);
    }
  }
  const texts = modules.map((module) => module.text);
  const run =
    parser !== undefined || host?.getBuiltinModule?.("node:vm") === undefined || texts.length === 0
      ? undefined
      : host
          .getBuiltinModule("node:child_process")
          .spawnSync("node", ["--experimental-vm-modules", "--no-warnings", "-e", MODULES_CHECK], {
            input: JSON.stringify(texts),
            encoding: "utf8",
          });
  const accepted: boolean[] =
    parser !== undefined && texts.length > 0
      ? parser.parse(texts)
      : run === undefined || run.error !== undefined || run.status !== 0
        ? []
        : JSON.parse(run.stdout);
  return sourceFiles.map((sourceFile) =>
    portedAccepted.has(sourceFile) || accepted[modules.indexOf(sourceFile)] === true
      ? { error: undefined }
      : getNodeParse(sourceFile),
  );
};

const getPortedParse = (sourceFile: ts.SourceFile, isModule = !isScriptFile(sourceFile)) => {
  try {
    return { error: getV8SyntaxError(sourceFile.text, isModule) };
  } catch (error) {
    if (!isStackOverflow(error)) throw error;
    throw new TlaTypeScriptError(
      "tla-ts can't tell whether Node rejects a file's syntax without a Node to parse it",
      sourceFile,
    );
  }
};

export const hasPortedEarlyError = (text: string) => {
  try {
    return getV8SyntaxError(text, true) !== undefined;
  } catch (error) {
    if (!isStackOverflow(error)) throw error;
    return true;
  }
};

export const isScriptRejected = (source: string) => {
  const sourceFile = ts.createSourceFile(
    "eval.js",
    source,
    { languageVersion: ts.ScriptTarget.ESNext, impliedNodeFormat: ts.ModuleKind.CommonJS },
    true,
    ts.ScriptKind.JS,
  );
  return (
    ts.isExternalModule(sourceFile) ||
    (getNodeParse(sourceFile) ?? getPortedParse(sourceFile)).error !== undefined ||
    hasStrictCallAssignment(sourceFile, hasUseStrict(sourceFile.statements))
  );
};

const CALL_ASSIGNMENT_CANDIDATE =
  /\+\+|--|\)(?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/|\/\/[^\n\r\u2028\u2029]*(?![^\n\r\u2028\u2029]))*(?:(?:[+\-*/%&|^]|<<|>>|>>>|\*\*|&&|\|\||\?\?)?=(?![=>])|\b(?:in|of)\b)/g;

const findCallAssignmentPositions = (text: string): number[] => {
  CALL_ASSIGNMENT_CANDIDATE.lastIndex = 0;
  const positions: number[] = [];
  for (;;) {
    const match = CALL_ASSIGNMENT_CANDIDATE.exec(text);
    if (match === null) break;
    positions.push(match.index);
  }
  return positions;
};

const hasPositionInRange = (positions: readonly number[], start: number, end: number): boolean => {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (positions[mid] < start) low = mid + 1;
    else high = mid;
  }
  return low < positions.length && positions[low] < end;
};

export const rejectEarlyErrors = (
  sourceFile: ts.SourceFile,
  parse = getNodeParse(sourceFile),
  isModule = !isScriptFile(sourceFile),
) => {
  const error = (parse ?? getPortedParse(sourceFile, isModule)).error;
  if (error !== undefined) {
    // V8 gives some errors line 0, as a rest element's initializer.
    const lineStarts = sourceFile.getLineStarts();
    throw createRejection(error.message, getNodeAt(sourceFile, lineStarts[error.line - 1] ?? 0));
  }
  const text = sourceFile.text;
  const hasWith = /\bwith\b/.test(text);
  const canPrune = !hasWith && !text.includes("<!--") && !text.includes("-->");
  const isTopStrict = isModule || hasUseStrict(sourceFile.statements);
  if (!isTopStrict && !hasWith && !text.includes("use strict") && !/\bclass\b/.test(text)) {
    return;
  }
  const candidatePositions = canPrune ? findCallAssignmentPositions(text) : undefined;
  if (candidatePositions !== undefined && candidatePositions.length === 0) return;
  const checkCallAssignment = (node: ts.Node, kind: ts.SyntaxKind) => {
    if (kind === ts.SyntaxKind.BinaryExpression) {
      const binary = node as ts.BinaryExpression;
      const opKind = binary.operatorToken.kind;
      if (
        opKind >= ts.SyntaxKind.FirstAssignment &&
        opKind <= ts.SyntaxKind.LastAssignment &&
        (binary.left.kind === ts.SyntaxKind.CallExpression ||
          binary.left.kind === ts.SyntaxKind.ParenthesizedExpression)
      ) {
        rejectCallAssignment(binary);
      }
      return;
    }
    if (
      kind === ts.SyntaxKind.PrefixUnaryExpression ||
      kind === ts.SyntaxKind.PostfixUnaryExpression
    ) {
      const op = (node as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression).operator;
      if (op === ts.SyntaxKind.PlusPlusToken || op === ts.SyntaxKind.MinusMinusToken) {
        rejectCallAssignment(node);
      }
      return;
    }
    if (kind === ts.SyntaxKind.ForInStatement || kind === ts.SyntaxKind.ForOfStatement) {
      rejectCallAssignment(node);
    }
  };
  const visitStrict = (node: ts.Node): void => {
    const kind = node.kind;
    if (kind <= ts.SyntaxKind.LastToken) return;
    if (
      candidatePositions !== undefined &&
      node.pos >= 0 &&
      !hasPositionInRange(candidatePositions, node.pos, node.end)
    ) {
      return;
    }
    if (hasWith && kind === ts.SyntaxKind.VariableStatement) rejectLexicalWithBody(node);
    checkCallAssignment(node, kind);
    ts.forEachChild(node, visitStrict);
  };
  const visitSloppy = (node: ts.Node): void => {
    const kind = node.kind;
    if (kind <= ts.SyntaxKind.LastToken) return;
    if (
      candidatePositions !== undefined &&
      node.pos >= 0 &&
      !hasPositionInRange(candidatePositions, node.pos, node.end)
    ) {
      return;
    }
    if (isStrictScope(node)) return visitStrict(node);
    if (hasWith && kind === ts.SyntaxKind.VariableStatement) rejectLexicalWithBody(node);
    ts.forEachChild(node, visitSloppy);
  };
  if (isTopStrict) {
    visitStrict(sourceFile);
  } else {
    visitSloppy(sourceFile);
  }
};

export const rejectScriptEarlyErrors = (sourceFile: ts.SourceFile) =>
  rejectEarlyErrors(sourceFile, getNodeParse(sourceFile, true), false);

const COMMON_JS_PARAMETERS = ["exports", "require", "module", "__filename", "__dirname"];

const MODULE_SYNTAX_ERRORS = [
  "Cannot use import statement outside a module",
  "Unexpected token 'export'",
  "Cannot use 'import.meta' outside a module",
];
const COMMON_JS_ONLY_ERRORS = [
  ...COMMON_JS_PARAMETERS.map((name) => `Identifier '${name}' has already been declared`),
  "await is only valid in async functions and the top level bodies of modules",
  "missing ) after argument list",
  "SyntaxError: Unexpected",
];

const compileCommonJs = (vm: typeof import("node:vm"), fileName: string, code: string) => {
  try {
    vm.compileFunction(code, COMMON_JS_PARAMETERS, { filename: fileName });
    return undefined;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return error;
  }
};

const getCommonJsError = (fileName: string, code: string) => {
  const host = globalThis.process;
  const vm = host?.versions?.bun === undefined ? host?.getBuiltinModule?.("node:vm") : undefined;
  if (vm === undefined) {
    const wrapped = `(function (${COMMON_JS_PARAMETERS.join(", ")}) { ${code.replace(/^#!.*/, "")}\n});`;
    const sourceFile = ts.createSourceFile(fileName, wrapped, ts.ScriptTarget.ESNext);
    return getPortedParse(sourceFile, false).error?.message;
  }
  return compileCommonJs(vm, fileName, code)?.message;
};

export const getCommonJsErrorSource = (fileName: string, code: string) =>
  compileCommonJs(process.getBuiltinModule("node:vm"), fileName, code)?.stack?.split(
    "\n    at ",
  )[0];

export const containsModuleSyntax = (fileName: string, code: string) => {
  const message = getCommonJsError(fileName, code);
  if (message === undefined) return false;
  const text = `SyntaxError: ${message}`;
  if (MODULE_SYNTAX_ERRORS.some((error) => text.includes(error))) return true;
  if (!COMMON_JS_ONLY_ERRORS.some((error) => text.includes(error))) return false;
  const module = ts.createSourceFile(
    fileName,
    code,
    { languageVersion: ts.ScriptTarget.ESNext, impliedNodeFormat: ts.ModuleKind.ESNext },
    true,
    ts.ScriptKind.JS,
  );
  return (getNodeParse(module) ?? getPortedParse(module)).error === undefined;
};
