import ts from "@typescript/typescript6";
import { isStackOverflow, TlaTypeScriptError } from "../errors";
import { splitNodeLines } from "../paths";
import { isErrorNamed } from "../realm-checks";
import { hasModifier, isJavaScriptFile } from "./context";
import { hasUseStrict, isStrictScope } from "./spec/eval-code";
import { stripTypes } from "./spec/strip-types";
import { getV8SyntaxError } from "./v8-syntax/parser";

const IS_MODULE = true;
const IS_NOT_MODULE = false;
const IS_STRICT = true;
const IS_SCRIPT = true;

const SK = ts.SyntaxKind;
const NF = ts.NodeFlags;
const forEachChild = ts.forEachChild;
const SK_LAST_TOKEN = SK.LastToken;
const SK_FIRST_ASSIGNMENT = SK.FirstAssignment;
const SK_LAST_ASSIGNMENT = SK.LastAssignment;
const SK_BINARY_EXPRESSION = SK.BinaryExpression;
const SK_PREFIX_UNARY_EXPRESSION = SK.PrefixUnaryExpression;
const SK_POSTFIX_UNARY_EXPRESSION = SK.PostfixUnaryExpression;
const SK_PLUS_PLUS_TOKEN = SK.PlusPlusToken;
const SK_MINUS_MINUS_TOKEN = SK.MinusMinusToken;
const SK_FOR_IN_STATEMENT = SK.ForInStatement;
const SK_FOR_OF_STATEMENT = SK.ForOfStatement;
const SK_CALL_EXPRESSION = SK.CallExpression;
const SK_PARENTHESIZED_EXPRESSION = SK.ParenthesizedExpression;
const SK_VARIABLE_STATEMENT = SK.VariableStatement;
const SK_WITH_STATEMENT = SK.WithStatement;

const createRejection = (message: string, node?: ts.Node) =>
  new TlaTypeScriptError(`SyntaxError: ${message}`, node);

const rejectLexicalWithBody = (node: ts.Node) => {
  if (
    node.kind !== SK_VARIABLE_STATEMENT ||
    node.parent?.kind !== SK_WITH_STATEMENT ||
    ((node as ts.VariableStatement).declarationList.flags & NF.BlockScoped) === 0
  ) {
    return;
  }
  throw createRejection("A declaration can't be the body of a statement", node);
};

export const getAssignedTarget = (node: ts.Node) => {
  const kind = node.kind;
  if (kind === SK_BINARY_EXPRESSION) {
    const binary = node as ts.BinaryExpression;
    const opKind = binary.operatorToken.kind;
    return opKind >= SK_FIRST_ASSIGNMENT && opKind <= SK_LAST_ASSIGNMENT ? binary.left : undefined;
  }
  if (kind === SK_PREFIX_UNARY_EXPRESSION || kind === SK_POSTFIX_UNARY_EXPRESSION) {
    const unary = node as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;
    return unary.operator === SK_PLUS_PLUS_TOKEN || unary.operator === SK_MINUS_MINUS_TOKEN
      ? unary.operand
      : undefined;
  }
  return kind === SK_FOR_IN_STATEMENT || kind === SK_FOR_OF_STATEMENT
    ? (node as ts.ForInStatement | ts.ForOfStatement).initializer
    : undefined;
};

const getAssignedTargetMessage = (node: ts.Node) =>
  node.kind === SK_BINARY_EXPRESSION
    ? "Invalid left-hand side in assignment"
    : node.kind === SK_PREFIX_UNARY_EXPRESSION
      ? "Invalid left-hand side expression in prefix operation"
      : node.kind === SK_POSTFIX_UNARY_EXPRESSION
        ? "Invalid left-hand side expression in postfix operation"
        : "Invalid left-hand side in for-loop";

const getCallAssignment = (node: ts.Node) => {
  let target = getAssignedTarget(node);
  while (target !== undefined && target.kind === SK_PARENTHESIZED_EXPRESSION) {
    target = (target as ts.ParenthesizedExpression).expression;
  }
  return target !== undefined && target.kind === SK_CALL_EXPRESSION ? target : undefined;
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
    forEachChild(node, (child) => hasStrictCallAssignment(child, isStrict)) === true
  );
};

const getNodeAt = (node: ts.Node, position: number): ts.Node =>
  forEachChild(node, (child) =>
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

// Node runs the modules that NODE_OPTIONS preloads, and they can print to stdout before and after the check.
const ANSWER_FILE = 3;

const openInput = (host: NodeJS.Process, input: string) => {
  const files = host.getBuiltinModule("node:fs");
  const name = `tla-ts-read-${host.getBuiltinModule("node:crypto").randomUUID()}`;
  const path = host
    .getBuiltinModule("node:path")
    .join(host.getBuiltinModule("node:os").tmpdir(), name);
  try {
    files.writeFileSync(path, input, { flag: "wx", mode: 0o600 });
    return files.openSync(path, "r");
  } finally {
    files.rmSync(path, { force: true });
  }
};

const getChildAnswer = (args: readonly string[], input: string) => {
  const host = globalThis.process;
  if (host?.getBuiltinModule === undefined) return undefined;
  // Node's spawnSync can stall on macOS as it sends a large input through a pipe.
  const descriptor = openInput(host, input);
  const run = host
    .getBuiltinModule("node:child_process")
    .spawnSync(
      host.versions.bun === undefined ? host.execPath : "node",
      ["--experimental-vm-modules", "--no-warnings", "-e", ...args],
      { encoding: "utf8", stdio: [descriptor, "ignore", "ignore", "pipe"] },
    );
  host.getBuiltinModule("node:fs").closeSync(descriptor);
  return run.output?.[ANSWER_FILE] ?? undefined;
};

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
const { readFileSync, writeSync } = require("node:fs");
const accepted = JSON.parse(readFileSync(0, "utf8")).map(isAccepted);
writeSync(${ANSWER_FILE}, accepted.map((isRead) => (isRead ? "1" : "0")).join(""));`;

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

export const isScriptFile = (sourceFile: ts.SourceFile) =>
  sourceFile.impliedNodeFormat !== ts.ModuleKind.ESNext && !ts.isExternalModule(sourceFile);

const VM_ACCEPTED_SCRIPTS = new WeakSet<ts.SourceFile>();

export const markVmAcceptedScript = (sourceFile: ts.SourceFile) => {
  VM_ACCEPTED_SCRIPTS.add(sourceFile);
};

const getErrorLine = (error: Error) =>
  Number(/:(\d+)$/.exec(error.stack?.split("\n")[0] ?? "")?.[1] ?? 1);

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
      if (!isErrorNamed(error, "SyntaxError")) throw error;
      return { error: { message: error.message, line: getErrorLine(error), arrow: undefined } };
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
  const lines = splitNodeLines(run.stderr);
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

const READ_CHECK = `
const answer = (verdict) => {
  require("node:fs").writeSync(${ANSWER_FILE}, verdict);
  process.exit();
};
const vm = require("node:vm");
const [language, kind] = process.argv.slice(1);
const written = require("node:fs").readFileSync(0, "utf8");
const strip = () => {
  const { stripTypeScriptTypes } = require("node:module");
  // Node 22.12 and older can't tell whether a TypeScript file parses.
  if (stripTypeScriptTypes === undefined) answer("read");
  try {
    return stripTypeScriptTypes(written);
  } catch (error) {
    // Node gives this code to an enum or a namespace, once it has parsed the whole file.
    answer(error.code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX" ? "unsupported" : "refused");
  }
};
const code = language === "js" ? written : strip();
const readers = {
  module: () => new vm.SourceTextModule(code),
  commonjs: () => vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"]),
};
const isRead = Object.keys(readers).some((name) => {
  if (kind !== "open" && kind !== name) return false;
  try {
    readers[name]();
    return true;
  } catch {
    return false;
  }
});
answer(isRead ? "read" : "refused");`;

const READ_VERDICTS = ["read", "refused", "unsupported"] as const;

/** How Node reads a file. It tries both ways if the file is open. */
export type NodeKind = "module" | "commonjs" | "open";

const findOutermost = (root: ts.Node, isFound: (node: ts.Node) => boolean) => {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (isFound(node)) found.push(node);
    else ts.forEachChild(node, visit);
  };
  ts.forEachChild(root, visit);
  return found;
};

const isJsx = (node: ts.Node) =>
  ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node);

const isJsxCode = (node: ts.Node) => ts.isJsxExpression(node) || ts.isJsxSpreadAttribute(node);

const isInJsxMarkup = (sourceFile: ts.SourceFile, position: number) => {
  let node: ts.Node = sourceFile;
  let isMarkup = false;
  for (;;) {
    const child = ts.forEachChild(node, (candidate) =>
      position >= candidate.getStart(sourceFile) && position < candidate.end
        ? candidate
        : undefined,
    );
    if (child === undefined) return isMarkup;
    if (isJsx(child)) isMarkup = true;
    else if (isJsxCode(child)) isMarkup = false;
    node = child;
  }
};

// Node can't read JSX, so it gets an array of the expressions in it.
const getTextWithoutJsx = (root: ts.Node): string => {
  const start = root.getStart();
  return findOutermost(root, isJsx).reduceRight(
    (text, jsx) =>
      `${text.slice(0, jsx.getStart() - start)}[${findOutermost(jsx, isJsxCode)
        .map((code) => getTextWithoutJsx(code).replace(/^\{([^]*)\}$/, "$1"))
        .join(", ")}]${text.slice(jsx.end - start)}`,
    root.getText(),
  );
};

// TypeScript reports o?.#x, f<T>.x and the types A | () => B and A & () => B, which Node reads in all but a few places.
export const USUALLY_READ_CODES = new Set([1385, 1387, 1477, 18030]);

const getReadVerdict = (text: string, language: "js" | "ts", kind: NodeKind) => {
  const answer = getChildAnswer([READ_CHECK, language, kind], text);
  return READ_VERDICTS.find((verdict) => verdict === answer);
};

interface CompiledTextOptions {
  kind: NodeKind;
  isVerbatim: boolean;
}

const getCompiledText = (sourceFile: ts.SourceFile, options: CompiledTextOptions) =>
  ts.transpileModule(sourceFile.text, {
    fileName: sourceFile.fileName,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: options.kind === "commonjs" ? ts.ModuleKind.CommonJS : ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.React,
      experimentalDecorators: true,
      verbatimModuleSyntax: options.isVerbatim,
    },
  }).outputText;

const isUnusual = (error: ts.Diagnostic) => !USUALLY_READ_CODES.has(error.code);

const hasTopLevelReturn = (node: ts.Node): boolean =>
  ts.isReturnStatement(node) ||
  (!ts.isFunctionLike(node) &&
    !ts.isClassStaticBlockDeclaration(node) &&
    forEachChild(node, hasTopLevelReturn) === true);

// Node's type stripping refuses both, and tsc reports them but compiles the file.
const isRefusedOnceCompiled = (sourceFile: ts.SourceFile) =>
  hasStrictCallAssignment(sourceFile, IS_STRICT) || hasTopLevelReturn(sourceFile);

/** Whether Node reads a file as it's written or as tsc compiles it, which drops a name declared twice. It's undefined if Node can't say. */
export const canNodeRead = (
  sourceFile: ts.SourceFile,
  kind: NodeKind,
  errors: readonly ts.Diagnostic[],
  hasDuplicateName: () => boolean,
) => {
  const unusual = errors.filter(isUnusual);
  if (unusual.some((error) => isInJsxMarkup(sourceFile, error.start ?? 0))) return false;
  const isJavaScript = isJavaScriptFile(sourceFile.fileName);
  const written = getReadVerdict(getTextWithoutJsx(sourceFile), isJavaScript ? "js" : "ts", kind);
  if (written === undefined) return errors.length === 0 ? undefined : unusual.length === 0;
  if (written === "read" || isJavaScript) return written === "read";
  if (errors.length > 0) return written === "unsupported";
  if (isRefusedOnceCompiled(sourceFile)) return false;
  const compiled = getReadVerdict(
    getCompiledText(sourceFile, { kind, isVerbatim: hasDuplicateName() }),
    "js",
    kind,
  );
  return compiled === undefined ? undefined : compiled === "read";
};

const getStrippedText = (sourceFile: ts.SourceFile) =>
  stripTypes(
    sourceFile.fileName.endsWith(".tsx")
      ? ts.createSourceFile(
          sourceFile.fileName,
          getTextWithoutJsx(sourceFile),
          ts.ScriptTarget.ESNext,
          true,
        )
      : sourceFile,
  );

interface TextEdit {
  start: number;
  end: number;
  text: string;
}

const getErasableSource = (sourceFile: ts.SourceFile) => {
  const edits: TextEdit[] = [];
  const addEnum = (node: ts.EnumDeclaration) => {
    const modifiers = node.modifiers?.filter((item) => item.kind !== ts.SyntaxKind.ConstKeyword);
    const name = node.name.getText();
    edits.push({
      start: modifiers?.at(-1)?.end ?? node.getStart(),
      end: node.members.pos,
      text: ` var ${name}; (function (${name}) { [`,
    });
    for (const member of node.members) {
      const end = member.initializer?.getStart() ?? member.end;
      edits.push({ start: member.getStart(), end, text: " " });
    }
    edits.push({ start: node.members.end, end: node.end, text: "]; })();" });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isTypeAssertionExpression(node)) {
      edits.push({ start: node.getStart(), end: node.expression.getStart(), text: " " });
    } else if (ts.isParameter(node) && ts.isParameterPropertyDeclaration(node, node.parent)) {
      for (const modifier of ts.getModifiers(node) ?? []) {
        edits.push({ start: modifier.getStart(), end: modifier.end, text: " " });
      }
    } else if (ts.isEnumDeclaration(node) && ts.isSourceFile(node.parent)) {
      if (hasModifier(node, ts.SyntaxKind.DeclareKeyword)) return;
      addEnum(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  if (edits.length === 0) return undefined;
  const parts: string[] = [];
  let position = 0;
  for (const edit of edits.toSorted((left, right) => left.start - right.start)) {
    parts.push(sourceFile.text.slice(position, edit.start), edit.text);
    position = edit.end;
  }
  const text = parts.join("") + sourceFile.text.slice(position);
  return ts.createSourceFile(sourceFile.fileName, text, ts.ScriptTarget.ESNext, true);
};

// Node's type stripping and tsc's output make a file with an import or an export strict.
const getStrictText = (code: string) => `"use strict";${code.replace(/^#!.*/, "")}`;

const hasModuleParser = () => {
  const host = globalThis.process;
  const vm = host?.versions?.bun === undefined ? host?.getBuiltinModule?.("node:vm") : undefined;
  return vm !== undefined && "SourceTextModule" in vm;
};

/** Parses an ES module as Node does, with tla-ts's port of V8's parser where this thread has no module parser. */
const getModuleParse = (text: string) => {
  if (!hasModuleParser()) return getPortedTextParse(text, IS_MODULE);
  try {
    new (process.getBuiltinModule("node:vm").SourceTextModule)(text);
    return { error: undefined };
  } catch (error) {
    if (!isErrorNamed(error, "SyntaxError")) throw error;
    return { error: { message: error.message, line: getErrorLine(error) } };
  }
};

const getCodeParse = (fileName: string, code: string, isScript: boolean) =>
  isScript ? { error: getCommonJsError(fileName, code) } : getModuleParse(code);

const findError = (run: () => void) => {
  try {
    run();
    return undefined;
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return error;
    throw error;
  }
};

/** Finds an error that Node may report as it loads a file. canNodeRead tells whether it does. */
export const findEarlyError = (
  sourceFile: ts.SourceFile,
  kind: NodeKind,
  hasDuplicateName: () => boolean,
) => {
  const fileName = sourceFile.fileName;
  const isScript = kind === "commonjs" || (kind === "open" && !ts.isExternalModule(sourceFile));
  const isJavaScript = isJavaScriptFile(fileName);
  const written = findError(() => {
    const code = isJavaScript ? sourceFile.text : getStrippedText(sourceFile);
    const isStrictScript = isScript && !isJavaScript && ts.isExternalModule(sourceFile);
    const text = isStrictScript ? getStrictText(code) : code;
    rejectEarlyErrors(sourceFile, getCodeParse(fileName, text, isScript), !isScript);
    if (isScript && !isJavaScript && hasTopLevelReturn(sourceFile)) {
      throw createRejection("Illegal return statement");
    }
  });
  if (written === undefined || isJavaScript || isRefusedOnceCompiled(sourceFile)) {
    return written;
  }
  const findCodeError = (getCode: () => string) =>
    findError(() => {
      const error = getCodeParse(fileName, getCode(), isScript).error;
      if (error !== undefined) throw createRejection(error.message);
    });
  const erasable = getErasableSource(sourceFile);
  if (
    erasable !== undefined &&
    findCodeError(() => getStrictText(getStrippedText(erasable))) === undefined
  ) {
    return undefined;
  }
  const findCompiledError = (options: { isVerbatim: boolean }) =>
    findCodeError(() => getCompiledText(sourceFile, { kind, isVerbatim: options.isVerbatim }));
  const verbatim = findCompiledError({ isVerbatim: true });
  const compiled =
    verbatim === undefined || hasDuplicateName()
      ? verbatim
      : findCompiledError({ isVerbatim: false });
  if (compiled === undefined) return undefined;
  return written.message.endsWith(compiled.message)
    ? written
    : new TlaTypeScriptError(`${fileName} ${compiled.message}`);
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

let sharedModulesWorker: InstanceType<typeof import("node:worker_threads").Worker> | undefined;

const MAX_ACCEPTED_MODULE_TEXTS = 256;
const MAX_ACCEPTED_MODULE_CHARS = 8 * 1024 * 1024;
const acceptedModuleTextCache = new Map<string, number>();
let acceptedModuleTextChars = 0;

const rememberAcceptedModuleText = (text: string) => {
  const len = text.length;
  if (len > 2 * 1024 * 1024) return;
  if (acceptedModuleTextCache.has(text)) {
    acceptedModuleTextCache.delete(text);
    acceptedModuleTextCache.set(text, len);
    return;
  }
  while (
    acceptedModuleTextCache.size >= MAX_ACCEPTED_MODULE_TEXTS ||
    (acceptedModuleTextCache.size > 0 && acceptedModuleTextChars + len > MAX_ACCEPTED_MODULE_CHARS)
  ) {
    const oldest = acceptedModuleTextCache.entries().next().value;
    if (oldest === undefined) break;
    acceptedModuleTextCache.delete(oldest[0]);
    acceptedModuleTextChars -= oldest[1];
  }
  acceptedModuleTextCache.set(text, len);
  acceptedModuleTextChars += len;
};

export const createModulesParser = () => {
  const host = globalThis.process;
  const threads = host?.getBuiltinModule?.("node:worker_threads");
  if (threads === undefined || host.versions.bun !== undefined) return undefined;
  const getWorker = () => {
    if (sharedModulesWorker !== undefined) return sharedModulesWorker;
    const worker = new threads.Worker(MODULES_WORKER, {
      eval: true,
      execArgv: ["--experimental-vm-modules", "--no-warnings"],
    });
    worker.unref();
    worker.on("exit", () => {
      if (sharedModulesWorker === worker) sharedModulesWorker = undefined;
    });
    sharedModulesWorker = worker;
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
    close: () => {},
  };
};

const PORTED_PARSE_MAX_LENGTH = 65_536;

const getChildParses = (texts: readonly string[]) => {
  const answer = getChildAnswer([MODULES_CHECK], JSON.stringify(texts));
  return answer?.length === texts.length ? [...answer].map((mark) => mark === "1") : undefined;
};

export const getNodeParses = (
  sourceFiles: readonly ts.SourceFile[],
  parser: ReturnType<typeof createModulesParser>,
) => {
  const modules: ts.SourceFile[] = [];
  const portedAccepted = new Set<ts.SourceFile>();
  for (let index = 0; index < sourceFiles.length; index++) {
    const sourceFile = sourceFiles[index];
    if (isScriptFile(sourceFile)) continue;
    const text = sourceFile.text;
    if (acceptedModuleTextCache.has(text)) {
      portedAccepted.add(sourceFile);
    } else if (text.length <= PORTED_PARSE_MAX_LENGTH && !hasPortedEarlyError(text)) {
      rememberAcceptedModuleText(text);
      portedAccepted.add(sourceFile);
    } else {
      modules.push(sourceFile);
    }
  }
  const texts = modules.map((module) => module.text);
  const accepted =
    texts.length === 0
      ? []
      : ((parser === undefined ? getChildParses(texts) : parser.parse(texts)) ?? []);
  for (let i = 0; i < accepted.length && i < modules.length; i++) {
    if (accepted[i] === true) {
      rememberAcceptedModuleText(modules[i].text);
      portedAccepted.add(modules[i]);
    }
  }
  return sourceFiles.map((sourceFile) =>
    portedAccepted.has(sourceFile) ? { error: undefined } : getNodeParse(sourceFile),
  );
};

/** Finds the ES modules that Node may refuse. */
export const findSuspiciousModules = (modules: readonly ts.SourceFile[]) => {
  if (hasModuleParser()) {
    return modules.filter((module) => getModuleParse(module.text).error !== undefined);
  }
  const length = modules.reduce((total, module) => total + module.text.length, 0);
  const accepted =
    length > PORTED_PARSE_MAX_LENGTH
      ? getChildParses(modules.map((module) => module.text))
      : undefined;
  return modules.filter((module, index) =>
    accepted === undefined ? hasPortedEarlyError(module.text) : !accepted[index],
  );
};

const getPortedTextParse = (text: string, isModule: boolean, sourceFile?: ts.SourceFile) => {
  try {
    return { error: getV8SyntaxError(text, { isModule }) };
  } catch (error) {
    if (!isStackOverflow(error)) throw error;
    throw new TlaTypeScriptError(
      "tla-ts can't tell whether Node rejects a file's syntax without a Node to parse it",
      sourceFile,
    );
  }
};

const getPortedParse = (sourceFile: ts.SourceFile, isModule = !isScriptFile(sourceFile)) =>
  getPortedTextParse(sourceFile.text, isModule, sourceFile);

export const hasPortedEarlyError = (text: string) => {
  try {
    return getV8SyntaxError(text, { isModule: true }) !== undefined;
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

const TRIVIA = String.raw`(?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/|\/\/[^\n\r\u2028\u2029]*(?![^\n\r\u2028\u2029]))*`;

export const WITH_STATEMENT_CANDIDATE = new RegExp(String.raw`\bwith${TRIVIA}\(`);

const CALL_ASSIGNMENT_CANDIDATE = new RegExp(
  String.raw`\+\+|--|\)${TRIVIA}(?:(?:[+\-*/%&|^]|<<|>>|>>>|\*\*|&&|\|\||\?\?)?=(?![=>])|\b(?:in|of)\b)`,
  "g",
);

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

interface EarlyErrorParse {
  error: { message: string; line: number } | undefined;
}

export const rejectEarlyErrors = (
  sourceFile: ts.SourceFile,
  parse: EarlyErrorParse | undefined = getNodeParse(sourceFile),
  isModule = !isScriptFile(sourceFile),
) => {
  const error = (parse ?? getPortedParse(sourceFile, isModule)).error;
  if (error !== undefined) {
    // V8 gives some errors line 0, as a rest element's initializer.
    const lineStarts = sourceFile.getLineStarts();
    throw createRejection(error.message, getNodeAt(sourceFile, lineStarts[error.line - 1] ?? 0));
  }
  const text = sourceFile.text;
  const isTopStrict = isModule || hasUseStrict(sourceFile.statements);
  const hasWith = !isTopStrict && WITH_STATEMENT_CANDIDATE.test(text);
  const canPrune = !hasWith;
  if (!isTopStrict && !hasWith && !text.includes("use strict") && !/\bclass\b/.test(text)) {
    return;
  }
  const candidatePositions = canPrune ? findCallAssignmentPositions(text) : undefined;
  if (candidatePositions !== undefined && candidatePositions.length === 0) return;
  const checkCallAssignment = (node: ts.Node, kind: ts.SyntaxKind) => {
    if (kind === SK_BINARY_EXPRESSION) {
      const binary = node as ts.BinaryExpression;
      const opKind = binary.operatorToken.kind;
      if (
        opKind >= SK_FIRST_ASSIGNMENT &&
        opKind <= SK_LAST_ASSIGNMENT &&
        (binary.left.kind === SK_CALL_EXPRESSION ||
          binary.left.kind === SK_PARENTHESIZED_EXPRESSION)
      ) {
        rejectCallAssignment(binary);
      }
      return;
    }
    if (kind === SK_PREFIX_UNARY_EXPRESSION || kind === SK_POSTFIX_UNARY_EXPRESSION) {
      const op = (node as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression).operator;
      if (op === SK_PLUS_PLUS_TOKEN || op === SK_MINUS_MINUS_TOKEN) {
        rejectCallAssignment(node);
      }
      return;
    }
    if (kind === SK_FOR_IN_STATEMENT || kind === SK_FOR_OF_STATEMENT) {
      rejectCallAssignment(node);
    }
  };
  const visitStrict = (node: ts.Node): void => {
    const kind = node.kind;
    if (kind <= SK_LAST_TOKEN) return;
    if (
      candidatePositions !== undefined &&
      node.pos >= 0 &&
      !hasPositionInRange(candidatePositions, node.pos, node.end)
    ) {
      return;
    }
    if (hasWith && kind === SK_VARIABLE_STATEMENT) rejectLexicalWithBody(node);
    checkCallAssignment(node, kind);
    forEachChild(node, visitStrict);
  };
  const visitSloppy = (node: ts.Node): void => {
    const kind = node.kind;
    if (kind <= SK_LAST_TOKEN) return;
    if (
      candidatePositions !== undefined &&
      node.pos >= 0 &&
      !hasPositionInRange(candidatePositions, node.pos, node.end)
    ) {
      return;
    }
    if (isStrictScope(node)) return visitStrict(node);
    if (hasWith && kind === SK_VARIABLE_STATEMENT) rejectLexicalWithBody(node);
    forEachChild(node, visitSloppy);
  };
  if (isTopStrict) {
    visitStrict(sourceFile);
  } else {
    visitSloppy(sourceFile);
  }
};

export const rejectScriptEarlyErrors = (sourceFile: ts.SourceFile) =>
  rejectEarlyErrors(sourceFile, getNodeParse(sourceFile, IS_SCRIPT), IS_NOT_MODULE);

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
    if (!isErrorNamed(error, "SyntaxError")) throw error;
    return error;
  }
};

const getCommonJsError = (fileName: string, code: string) => {
  const host = globalThis.process;
  const vm = host?.versions?.bun === undefined ? host?.getBuiltinModule?.("node:vm") : undefined;
  if (vm === undefined) {
    const wrapped = `(function (${COMMON_JS_PARAMETERS.join(", ")}) { ${code.replace(/^#!.*/, "")}\n});`;
    return getPortedTextParse(wrapped, IS_NOT_MODULE).error;
  }
  const error = compileCommonJs(vm, fileName, code);
  return error === undefined ? undefined : { message: error.message, line: getErrorLine(error) };
};

export const getCommonJsErrorSource = (fileName: string, code: string) =>
  compileCommonJs(process.getBuiltinModule("node:vm"), fileName, code)?.stack?.split(
    "\n    at ",
  )[0];

export const containsModuleSyntax = (fileName: string, code: string) => {
  const message = getCommonJsError(fileName, code)?.message;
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
