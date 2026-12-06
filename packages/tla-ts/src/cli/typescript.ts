import type { Node, SourceFile, ThrowStatement } from "@typescript/typescript6";
import type { PreparedModule } from "../tlc/order";
import { fileSystem } from "../file-system";
import { availableParallelism, tmpdir, totalmem } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getHeapStatistics } from "node:v8";
import {
  MODULE_UNCAUGHT_LOCATION,
  TRACE_UNCAUGHT_HINT,
  UNCAUGHT_EXCEPTION_EXIT_CODE,
  UNHANDLED_REJECTION_LOCATION,
  UNHANDLED_REJECTION_PREFIX,
  UNHANDLED_REJECTION_SUFFIX,
  UNSETTLED_AWAIT_EXIT_CODE,
  UNSETTLED_AWAIT_WARNING,
} from "../exit-codes";
import { getJsTlaRuntime } from "../compile";
import { parseConfig } from "../config";
import {
  isStackOverflow,
  TlaCommonJsLoadError,
  TlaError,
  TlaLinkError,
  TlaSharedBaseError,
  TlaStrippingError,
  type TypelessModule,
} from "../errors";
import { KEY_SEPARATOR } from "../resolve";
import type { CheckBase } from "../search";
import type { TlcVersion } from "../tlc/version";
import { getClockRuns } from "../typescript/spec/clock";
import { foldNames } from "../typescript/spec/library";
import { printCode } from "../typescript/spec/code-tree";
import { getPatchedUnits } from "../typescript/spec/units";
import type { ProgramFile } from "../typescript/spec/specialize";
import type { ExportCounts } from "../typescript/spec/frame";
import type { ProgramSystem, Runner } from "../typescript/system";

interface NodeWarning {
  message: string;
  code: string | undefined;
}

export interface CompiledInput {
  path: string;
  specPath: string;
  source: string;
  config: string;
  loadModule: (name: string) => string | undefined;
  preparedModules: PreparedModule[];
  isScript: boolean;
  notes: string[];
  warnings?: readonly NodeWarning[];
  exportCounts?: ExportCounts;
  frame?: string;
  base?: CheckBase;
  strings?: readonly string[];
  exportTables?: ReadonlyMap<string, number>;
}

const TLC_ESCAPES = new Map([
  ["n", "\n"],
  ["t", "\t"],
]);

// The escapes of a TLA+ string literal, which TLC reads and prints.
const TLA_ESCAPES = new Map([
  ['"', '\\"'],
  ["\\", "\\\\"],
  ["\n", "\\n"],
  ["\t", "\\t"],
]);

const isNodeText = (text: string) =>
  text.isWellFormed() &&
  [...text].every((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code === 9 || code === 10 || (code >= 32 && code < 127) || code > 159;
  });

const getTlaString = (text: string) =>
  `"${text.replace(/["\\\n\t]/g, (character) => TLA_ESCAPES.get(character) ?? character)}"`;

const MISSING_REQUIRE_PREFIX =
  "tla-ts can't print Node's CommonJS error without its loader frames\n";

const getMissingRequireText = (text: string) => {
  if (
    process.env.NODE_OPTIONS ||
    process.execArgv.some((argument) => !/^--(?:stack-size|max-old-space-size)=\d+$/.test(argument))
  ) {
    return undefined;
  }
  const separator = text.indexOf("\n\n");
  const [position, request, ...requireStack] = (
    separator === -1 ? text : text.slice(0, separator)
  ).split("\n");
  const location = separator === -1 ? undefined : text.slice(separator + 2);
  if (!/^\d+:\d+$/.test(position) || !request || requireStack.length === 0) return undefined;

  const directory = fileSystem.mkdtempSync(
    join(fileSystem.realpathSync(tmpdir()), "tla-ts-require-"),
  );
  const entry = join(directory, "entry.cjs");
  try {
    fileSystem.writeFileSync(entry, 'require("./missing.cjs");\n', { flag: "wx" });
    const reference = process
      .getBuiltinModule("node:child_process")
      .spawnSync(process.execPath, [entry], {
        cwd: directory,
        encoding: "utf8",
      });
    if (reference.status !== 1) return undefined;
    const lines = reference.stderr.split("\n");
    const frames = lines.filter((line) => line.startsWith("    at "));
    const wrapper = frames.at(-2);
    const compile = frames.at(-1);
    if (
      !/^node:internal\/modules\/cjs\/loader:\d+$/.test(lines[0]) ||
      frames.length !== 10 ||
      wrapper !== `    at Object.<anonymous> (${entry}:1:1)` ||
      !compile?.startsWith("    at Module._compile (node:internal/modules/cjs/loader:")
    ) {
      return undefined;
    }
    const error = new Error(
      `Cannot find module '${request}'\nRequire stack:\n${requireStack.map((path) => `- ${path}`).join("\n")}`,
    );
    Object.defineProperty(error, "stack", {
      value: [
        `Error: ${error.message}`,
        ...frames.slice(0, -2),
        `    at Object.<anonymous> (${requireStack[0]}:${position})`,
        compile.replace(/ \{$/, ""),
      ].join("\n"),
      configurable: true,
      writable: true,
    });
    Object.assign(error, { code: "MODULE_NOT_FOUND", requireStack });
    const inspect = process.getBuiltinModule("node:util").inspect;
    return `${location ?? lines.slice(0, 3).join("\n")}\n\n${inspect(error, {
      colors: false,
      customInspect: false,
      depth: Math.max(inspect.defaultOptions.depth ?? 2, 5),
    })}\n\nNode.js ${process.version}\n`;
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
};

export const getNodeExit = (message: string) => {
  const quoted = message
    .split('The first argument of Assert evaluated to FALSE; the second argument was:\n"')
    .at(1);
  if (quoted === undefined) return undefined;
  const text = quoted
    .slice(0, -1)
    .replace(/\\(.)/g, (_value, character: string) => TLC_ESCAPES.get(character) ?? character);
  if (text.startsWith(MISSING_REQUIRE_PREFIX)) {
    const stderr = getMissingRequireText(text.slice(MISSING_REQUIRE_PREFIX.length));
    return stderr === undefined ? undefined : { code: UNCAUGHT_EXCEPTION_EXIT_CODE, stderr };
  }
  const exited = /^the program exits with code (\d+)$/.exec(text);
  if (exited !== null) return { code: Number(exited[1]), stderr: "" };
  if (text.startsWith(UNSETTLED_AWAIT_WARNING)) {
    return { code: UNSETTLED_AWAIT_EXIT_CODE, stderr: `Warning: ${text}\n\n\n\n` };
  }
  const isNodeLocation = /^(?:file:\/\/|\/|[A-Za-z]:\\|node:internal\/)[^\n]*:\d+\n/.test(
    text.replace(/^\n/, ""),
  );
  return isNodeLocation
    ? { code: UNCAUGHT_EXCEPTION_EXIT_CODE, stderr: `${text}\n\nNode.js ${process.version}\n` }
    : undefined;
};

const WELL_KNOWN_PROTOTYPES = [
  "Array",
  "ArrayBuffer",
  "Function",
  "Map",
  "Set",
  "Object",
  "TypedArray",
  "RegExp",
  "Date",
  "DataView",
  "Error",
  "AggregateError",
  "RangeError",
  "TypeError",
  "Boolean",
  "Number",
  "String",
  "Promise",
  "WeakMap",
  "WeakSet",
];

interface NodeFile {
  number: number;
  url: string;
  isMapped: boolean;
  lines: ReadonlyMap<number, string>;
  sites: ReadonlyMap<number, string>;
}

const ERROR_TEXT = String.raw`NodeStartsWith(u, p) == Len(u) >= Len(p) /\ SubSeq(u, 1, Len(p)) = p
NodeEndsWith(u, p) == Len(u) >= Len(p) /\ SubSeq(u, Len(u) - Len(p) + 1, Len(u)) = p
NodeIncludes(u, p) == StringIndexOf(u, p, 0) # -1
\* The value of the property k that the object o has or inherits, which no accessor gives, as Get
\* gives it, or Empty where an accessor does.
RECURSIVE NodeDataGet(_, _, _)
NodeDataGet(s, o, k) ==
  IF o = Null THEN Undefined ELSE
  LET d == OrdinaryGetOwnProperty(O(s, o), k) IN
  IF d = Absent THEN NodeDataGet(s, O(s, o).proto, k) ELSE IF IsDataDescriptor(d) THEN d.value ELSE Empty
\* getNodeConstructorName: the name of the first constructor of the prototypes of v, or Empty.
RECURSIVE NodeConstructorName(_, _, _)
NodeConstructorName(s, v, p) ==
  IF p = Null THEN Empty ELSE
  LET known == {k \in {${WELL_KNOWN_PROTOTYPES.map((name) => `<<"${name}Prototype", N("${name}")>>`).join(", ")}} :
                  k[1] \in DOMAIN s.realm /\ SameValue(p, Intrinsic(s, k[1]))}
      d == OrdinaryGetOwnProperty(O(s, p), SV("constructor"))
      f == IF d # Absent /\ IsDataDescriptor(d) /\ IsCallable(s, d.value) THEN d.value ELSE Empty
      name == IF f = Empty THEN Empty ELSE NodeDataGet(s, f, SV("name"))
      instance == IF f = Empty \/ name = Empty \/ ~IsString(name) \/ name.value = <<>> THEN Empty
                  ELSE IF ~SameValue(NodeDataGet(s, f, SymHasInstance), NodeDataGet(s, Intrinsic(s, "FunctionPrototype"), SymHasInstance)) THEN Empty
                  ELSE LET h == OrdinaryHasInstance(s, f, v) IN IF IsAbrupt(h) THEN False ELSE Val(h)
  IN IF known # {} THEN (CHOOSE k \in known : TRUE)[2]
     ELSE IF f # Empty /\ (name = Empty \/ (IsString(name) /\ name.value # <<>> /\ instance = Empty)) THEN Empty
     ELSE IF instance = True THEN name.value
     ELSE NodeConstructorName(s, v, O(s, p).proto)
\* improveStack: the stack with the constructor's name where the error's name ends in Error.
NodeImproveStack(stack, constructor, name, tag) ==
  LET dot == StringLastIndexOf(tag, <<46>>, Len(tag) - 1)
      prefix == IF tag = <<>> THEN constructor
                ELSE IF constructor = (IF dot >= 1 THEN SubSeq(tag, dot + 2, Len(tag)) ELSE tag) THEN tag
                ELSE constructor \o N(" [") \o tag \o N("]")
      len == Len(name)
  IN IF NodeEndsWith(name, N("Error")) /\ NodeStartsWith(stack, name) /\ (Len(stack) = len \/ stack[len + 1] \in {10, 58}) /\ name # prefix
     THEN IF NodeIncludes(prefix, name) THEN prefix \o SubSeq(stack, len + 1, Len(stack))
          ELSE prefix \o N(" [") \o name \o N("]") \o SubSeq(stack, len + 1, Len(stack))
     ELSE stack
\* The stack that Node's inspect reads, but for its frames past the first, or Empty.
NodeErrorStack(s, v) ==
  LET o == O(s, v) IN
  IF "stack" \in DOMAIN o.slots THEN (IF IsString(o.slots.stack) THEN o.slots.stack.value ELSE Empty)
  ELSE IF "trace" \notin DOMAIN o.slots \/ "dropped" \in DOMAIN o.slots.trace THEN Empty ELSE
  LET t == o.slots.trace
      h == IF t.limit < 0 THEN ErrorBuiltin(s, Undefined, "toString", v, <<>>, Undefined) ELSE StackHeader(s, v, t)
  IN IF IsAbrupt(h) THEN Empty
     ELSE IF t.limit < 1 THEN Val(h).value
     ELSE Val(h).value \o (IF WalkFrames(h.s, [t EXCEPT !.limit = 1], t.callers, <<>>, [NoFrames EXCEPT !.isText = FALSE]).count = 1 THEN N("\n    at ") ELSE <<>>)
NodeErrorText(s, v) ==
  LET o == O(s, v)
      own == OrdinaryGetOwnProperty(o, SV("stack"))
  IN IF o.class # "error" \/ ProxyOnChain(s, v) \/ own = Absent \/ IsDataDescriptor(own)
        \/ ~SameValue(own.get, O(s, Intrinsic(s, "ErrorPrototype")).slots.stackGet) THEN Empty ELSE
  LET stack == NodeErrorStack(s, v)
      m == NodeDataGet(s, v, SV("message"))
      n == NodeDataGet(s, v, SV("name"))
      tagged == NodeDataGet(s, v, SymToStringTag)
      ownTag == OrdinaryGetOwnProperty(o, SymToStringTag)
  IN IF stack = Empty \/ stack = <<>> \/ m = Empty \/ n = Empty \/ tagged = Empty
        \/ ~(IsString(m) \/ m = Undefined) \/ ~(IsString(n) \/ n = Undefined) THEN Empty ELSE
  LET message == IF IsString(m) THEN m.value ELSE <<>>
      name == IF IsString(n) THEN n.value ELSE N("Error")
      tag == IF ~IsString(tagged) \/ (ownTag # Absent /\ ownTag.enumerable = True) THEN <<>> ELSE tagged.value
      keys == OwnKeysOf(o)
      isHidden(k) ==
        LET d == o.props[PropBucket(k)][k] IN
        /\ k \notin {SV("cause"), SV("errors"), SV("error"), SV("suppressed")}
        /\ (d.enumerable = False
            \/ k = SV("stack")
            \/ (k = SV("message") /\ (~IsString(m) \/ NodeIncludes(stack, message)))
            \/ (k = SV("name") /\ (~IsString(n) \/ NodeIncludes(stack, name))))
      constructor == NodeConstructorName(s, v, v)
  IN IF ~(\A i \in DOMAIN keys : isHidden(keys[i])) \/ constructor = Empty THEN Empty ELSE
  LET improved == NodeImproveStack(stack, constructor, name, tag)
      found == IF message = <<>> THEN -1 ELSE StringIndexOf(improved, message, 0)
      pos == IF found <= 0 THEN 0 ELSE found + Len(message)
      start == StringIndexOf(improved, N("\n    at"), pos)
  IN IF start = -1 THEN <<91>> \o improved \o <<93>> ELSE SubSeq(improved, 1, start)
\* Where Node says an error that a promise rejected with, or that an ES module threw, was made: the
\* first frame of its stack, in a line that FileLines holds of one of the files shown, or Empty.
NodeErrorSource(s, v, shown) ==
  LET o == O(s, v) IN
  IF "trace" \notin DOMAIN o.slots \/ "dropped" \in DOMAIN o.slots.trace \/ o.slots.trace.limit < 1 THEN Empty ELSE
  LET w == WalkFrames(s, [o.slots.trace EXCEPT !.limit = 1], o.slots.trace.callers, <<>>, [NoFrames EXCEPT !.isText = FALSE]) IN
  IF w.count # 1 \/ w.positions[1] = <<>> \/ w.positions[1][1] \notin DOMAIN FileLines \/ w.positions[1][1] \notin shown
     \/ FileLines[w.positions[1][1]] = Empty \/ w.positions[1][2] \notin DOMAIN FileLines[w.positions[1][1]]
     \/ FileLines[w.positions[1][1]][w.positions[1][2]] = Empty THEN Empty ELSE
  LET f == w.positions[1][1]
      n == w.positions[1][2]
      line == FileLines[f][n]
      pad == FilePads[f][n]
      column == w.positions[1][3]
  IN IF column > Len(line) + 1 THEN Empty
     ELSE FileUrls[f] \o <<58>> \o NumToString(NumFromInt(n)) \o <<10>> \o line \o <<10>>
          \o [i \in 1..(column - 1) |-> IF pad # Empty THEN pad[i] ELSE IF line[i] = 9 THEN 9 ELSE 32] \o <<94>>`;

const getJsTlaScriptSteps = (
  files: readonly NodeFile[],
  unsettledText: string | undefined,
  hasMissingRequires: boolean,
) => {
  const getUnits = (text: string) =>
    `<<${Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)).join(", ")}>>`;
  const getLineUnits = (line: string) => {
    const units = getUnits(line);
    const patched = printCode(getPatchedUnits(line));
    return patched.length < units.length ? patched : units;
  };
  const getFunction = (pairs: string[]) =>
    pairs.length === 0 ? "[key \\in {} |-> Empty]" : pairs.join(" @@ ");
  const stop = getTlaString("tla-ts can't print what Node prints for this uncaught exception");
  const characters = [
    ...new Set([
      "\t",
      "\n",
      ...Array.from({ length: 95 }, (_value, index) => String.fromCharCode(index + 32)),
      ...files.flatMap((file) => [...[...file.lines.values(), ...file.sites.values()].join("")]),
    ]),
  ].filter(isNodeText);
  const getPad = (line: string) => {
    const bytes = Buffer.from(line, "utf8");
    const pad = Array.from({ length: line.length }, (_value, position) =>
      bytes[position] === 9 ? 9 : 32,
    );
    return pad.some((unit, position) => (unit === 9) !== (line.charCodeAt(position) === 9))
      ? `<<${pad.join(", ")}>>`
      : "Empty";
  };
  const numbered = new Map(files.map((file) => [file.number, file]));
  const getByFile = (text: (file: NodeFile) => string) =>
    `<<${Array.from(
      { length: [...numbered.keys()].reduce((most, number) => Math.max(most, number), 0) },
      (_value, index) => {
        const file = numbered.get(index + 1);
        return file === undefined ? "Empty" : text(file);
      },
    ).join(", ")}>>`;
  const getByLine = (file: NodeFile, text: (line: string) => string) =>
    `<<${Array.from(
      { length: [...file.lines.keys()].reduce((most, number) => Math.max(most, number), 0) },
      (_value, index) => {
        const line = file.lines.get(index + 1);
        return line === undefined ? "Empty" : text(line);
      },
    ).join(", ")}>>`;
  return `VARIABLE programDone
ThrowSiteLocation(site) ==
  CASE ${files.flatMap((file) => [...file.sites].map((entry) => `site = <<${file.number}, ${entry[0]}>> -> ${getTlaString(entry[1])}\n    [] `)).join("")}OTHER -> Empty
FileUrls == ${getByFile((file) => getUnits(file.url))}
MappedFiles == {${files.flatMap((file) => (file.isMapped ? [file.number] : [])).join(", ")}}
FileLines == ${getByFile((file) => getByLine(file, getLineUnits))}
FilePads == ${getByFile((file) => getByLine(file, getPad))}
UnitCharacters == ${getFunction(characters.filter((character) => character.length === 1).map((character) => `${character.charCodeAt(0)} :> ${getTlaString(character)}`))}
PairCharacters == ${getFunction(characters.filter((character) => character.length === 2).map((character) => `<<${character.charCodeAt(0)}, ${character.charCodeAt(1)}>> :> ${getTlaString(character)}`))}
RECURSIVE UnitsToText(_)
UnitsToText(units) ==
  IF units = <<>> THEN "" ELSE
  IF Len(units) > 1 /\\ <<units[1], units[2]>> \\in DOMAIN PairCharacters
  THEN PairCharacters[<<units[1], units[2]>>] \\o UnitsToText(SubSeq(units, 3, Len(units)))
  ELSE UnitCharacters[Head(units)] \\o UnitsToText(Tail(units))
RECURSIVE IsNodeText(_)
IsNodeText(units) ==
  \\/ units = <<>>
  \\/ Len(units) > 1 /\\ <<units[1], units[2]>> \\in DOMAIN PairCharacters /\\ IsNodeText(SubSeq(units, 3, Len(units)))
  \\/ Head(units) \\in DOMAIN UnitCharacters /\\ IsNodeText(Tail(units))
NodeText(units) == IF units # Empty /\\ IsNodeText(units) THEN UnitsToText(units) ELSE Empty
${foldNames(ERROR_TEXT)}
${
  hasMissingRequires
    ? `RECURSIVE JoinRequireFields(_)
JoinRequireFields(fields) ==
  IF fields = <<>> THEN "" ELSE "\\n" \\o UnitsToText(Head(fields)) \\o JoinRequireFields(Tail(fields))
${foldNames(`NodeRequireErrorUnchanged(s, v, where) ==
  LET o == O(s, v)
      stack == OrdinaryGetOwnProperty(o, SV("stack"))
      message == OrdinaryGetOwnProperty(o, SV("message"))
      code == OrdinaryGetOwnProperty(o, SV("code"))
      paths == OrdinaryGetOwnProperty(o, SV("requireStack"))
  IN IF o.class # "error" \\/ o.proto # Intrinsic(s, "ErrorPrototype")
        \\/ "stack" \\in DOMAIN o.slots \\/ "trace" \\in DOMAIN o.slots
        \\/ OwnKeysOf(o) # <<SV("stack"), SV("message"), SV("code"), SV("requireStack")>>
        \\/ ~IsAccessorDescriptor(stack)
        \\/ ~IsDataDescriptor(message) \\/ ~IsDataDescriptor(code) \\/ ~IsDataDescriptor(paths) THEN FALSE
     ELSE IF code # DataDesc(SV("MODULE_NOT_FOUND"), TRUE, TRUE, TRUE)
             \\/ stack.get # O(s, Intrinsic(s, "ErrorPrototype")).slots.stackGet
             \\/ message # DataDesc(Str(N("Cannot find module '") \\o where.request \\o <<39, 10>>
                   \\o N("Require stack:") \\o RequireStackText(where.paths)), TRUE, FALSE, TRUE)
             \\/ paths # DataDesc(paths.value, TRUE, TRUE, TRUE) \\/ ~IsObject(paths.value) THEN FALSE
     ELSE LET a == O(s, paths.value)
          IN a.class = "array" /\\ a.proto = Intrinsic(s, "ArrayPrototype")
             /\\ NodeDataGet(s, paths.value, SV("constructor")) = Intrinsic(s, "Array")
             /\\ NodeDataGet(s, paths.value, SymToStringTag) = Undefined
             /\\ Len(OwnKeysOf(a)) = Len(where.paths) + 1
             /\\ OrdinaryGetOwnProperty(a, SV("length")).value = IntV(Len(where.paths))
             /\\ (\\A i \\in DOMAIN where.paths :
                   OrdinaryGetOwnProperty(a, Str(NumToString(NumFromInt(i - 1)))) =
                   DataDesc(Str(where.paths[i]), TRUE, TRUE, TRUE))
NodeMissingRequireText(s, v, where, location) ==
  IF where.site = <<>>
     \\/ NodeDataGet(s, Intrinsic(s, "GlobalObject"), SV("Error")) # Intrinsic(s, "Error")
     \\/ NodeDataGet(s, Intrinsic(s, "Error"), SV("prepareStackTrace")) # Undefined
     \\/ NodeDataGet(s, v, SV("name")) # SV("Error")
     \\/ NodeDataGet(s, v, SV("constructor")) # Intrinsic(s, "Error")
     \\/ NodeDataGet(s, v, SymToStringTag) # Undefined
     \\/ (location # Empty /\\ ~NodeRequireErrorUnchanged(s, v, where)) THEN ${stop}
  ELSE LET data == <<where.request>> \\o where.paths
       IN IF \\E i \\in DOMAIN data : ~IsNodeText(data[i]) \\/ NodeIncludes(data[i], <<10>>)
          THEN ${stop}
          ELSE ${getTlaString(MISSING_REQUIRE_PREFIX)} \\o ToString(where.site[2]) \\o ":" \\o ToString(where.site[3])
               \\o JoinRequireFields(data) \\o (IF location = Empty THEN "" ELSE "\\n\\n" \\o location)`)}`
    : ""
}
NodeUncaughtText(r) ==
  LET where == r.c.target
      v == r.c.value
      text == IF IsObject(v) \\/ IsSymbol(v) THEN Empty ELSE NodeText(PrimitiveToUnits(v))
      errorText == IF IsObject(v) THEN NodeText(NodeErrorText(r.s, v)) ELSE Empty
      source == CASE ~IsObject(v) \\/ where = Empty -> Empty
                  [] where.kind \\in {"module", "rejection"} -> NodeText(NodeErrorSource(r.s, v, DOMAIN FileLines))
                  \\* Node shows where an error that a file of a source map throws was made.
                  [] where.kind = "throw" /\\ where.site[1] \\in MappedFiles -> NodeText(NodeErrorSource(r.s, v, MappedFiles))
                  [] OTHER -> Empty
  IN CASE ${
    hasMissingRequires
      ? `where # Empty /\\ where.kind = "requireNotFound" -> NodeMissingRequireText(r.s, v, where, Empty)
       [] where # Empty /\\ where.kind = "throw" /\\ IsObject(v) /\\ "requireFailure" \\in DOMAIN O(r.s, v).slots
          /\\ ThrowSiteLocation(where.site) # Empty ->
            NodeMissingRequireText(r.s, v, O(r.s, v).slots.requireFailure, ThrowSiteLocation(where.site))
       [] `
      : ""
  }where # Empty /\\ where.kind = "unsettled" -> ${unsettledText === undefined ? stop : getTlaString(unsettledText)}
       [] where = Empty \\/ (IsObject(v) /\\ errorText = Empty) \\/ (~IsObject(v) /\\ text = Empty) -> ${stop}
       [] IsObject(v) /\\ source # Empty -> source \\o "\\n\\n" \\o errorText
       [] IsObject(v) /\\ where.kind = "throw" /\\ ThrowSiteLocation(where.site) # Empty -> ThrowSiteLocation(where.site) \\o "\\n\\n" \\o errorText
       [] IsObject(v) -> ${stop}
       [] where.kind = "module" -> ${getTlaString(`\n${MODULE_UNCAUGHT_LOCATION}\n`)} \\o text \\o ${getTlaString(`\n${TRACE_UNCAUGHT_HINT}`)}
       [] where.kind = "rejection" ->
            ${getTlaString(`${UNHANDLED_REJECTION_LOCATION}\n\n${UNHANDLED_REJECTION_PREFIX}"`)} \\o text \\o ${getTlaString(`"${UNHANDLED_REJECTION_SUFFIX}`)}
       [] where.kind = "throw" /\\ ThrowSiteLocation(where.site) # Empty -> "\\n" \\o ThrowSiteLocation(where.site) \\o "\\n" \\o text \\o ${getTlaString(`\n${TRACE_UNCAUGHT_HINT}`)}
       [] OTHER -> ${stop}
${getClockRuns("ApplyTo(RunProgram, t)")}
Init ==
  /\\ \\A r \\in ClockRuns(<<>>, InitialState) :
       IF r.c.type = "throw" THEN ClockTrace(r.s) /\\ Assert(FALSE, NodeUncaughtText(r)) ELSE TRUE
  /\\ programDone = TRUE
Next == UNCHANGED programDone`;
};

const getTypelessWarnings = async (
  path: string,
  text: string,
  modules: readonly TypelessModule[],
  system: ProgramSystem,
): Promise<NodeWarning[]> => {
  const { getTypelessManifest } = await import("../typescript/spec/resolve");
  const realPath = fileSystem.realpathSync(path);
  const manifest = getTypelessManifest(realPath, text, system);
  return [...(manifest === undefined ? [] : [{ path: realPath, manifest }]), ...modules].map(
    (module) => ({
      message: `Module type of ${pathToFileURL(module.path).href} is not specified and it doesn't parse as CommonJS.\nReparsing as ES module because module syntax was detected. This incurs a performance overhead.\nTo eliminate this warning, add "type": "module" to ${module.manifest}.`,
      code: "MODULE_TYPELESS_PACKAGE_JSON",
    }),
  );
};

const getProgramRunner = async (runner: Runner) =>
  runner === "node" ? runner : (await import("../typescript/spec/tsx")).getTsxRuntime(runner);

const compileJsTlaEntry = async (
  path: string,
  setBound: number | undefined,
  isStrictThrows: boolean,
  runner: Runner,
  heldExports: ReadonlyMap<number, string> = new Map(),
): Promise<CompiledInput> => {
  const ts = (await import("@typescript/typescript6")).default;
  const { compileToJsTla, rejectModuleEntry } = await import("../typescript/spec/compile");
  const { isScript } = await import("../typescript/context");
  const { getExportCounts } = await import("../typescript/spec/frame");
  const { getModuleFormat } = await import("../typescript/spec/resolve");
  const { getHostSystem } = await import("../typescript/system");
  const { getCompiledText, isStrippedTypeScript, parseFile } =
    await import("../typescript/program");
  const { stripTypes } = await import("../typescript/spec/strip-types");
  const runtime = await getJsTlaRuntime();
  const system = getHostSystem(await getProgramRunner(runner));
  const source = fileSystem.readFileSync(path, "utf8");
  const text = getCompiledText(path, source, system);
  const sourceFile = ts.createSourceFile(
    path,
    runner === "node" ? text : source,
    ts.ScriptTarget.ESNext,
    true,
  );
  const code = isStrippedTypeScript(path, system) ? stripTypes(sourceFile) : text;
  const lines = code.split(/\r\n|[\n\r\u2028\u2029]/);
  const isModule = getModuleFormat(path, text, system) === "module";
  const url =
    isModule || /\.[cm]?ts$/.test(path)
      ? pathToFileURL(fileSystem.realpathSync(path)).href
      : fileSystem.realpathSync(path);
  const getLocationIn =
    (fileUrl: string, fileLines: readonly string[], file: SourceFile) => (node: Node) => {
      const start = file.getLineAndCharacterOfPosition(node.getStart());
      const bytes = Buffer.from(fileLines[start.line], "utf8");
      const padding = Array.from({ length: start.character }, (_value, index) =>
        bytes[index] === 9 ? "\t" : " ",
      ).join("");
      const location = `${fileUrl}:${start.line + 1}\n${fileLines[start.line]}\n${padding}^`;
      return isNodeText(location) ? location : undefined;
    };
  const getLocation = getLocationIn(url, lines, sourceFile);
  const getNodeFile = (file: ProgramFile, index: number): NodeFile[] => {
    const isEntry = index === 0;
    if (
      !isEntry &&
      (file.kind === "json" || file.kind === "host" || !fileSystem.existsSync(file.path))
    ) {
      return [];
    }
    if (file.positions !== undefined) {
      const original = fileSystem.readFileSync(file.path, "utf8");
      // Node's source map shows a line of the file's source, which it splits at \r?\n alone.
      const isSplit = !/\r(?!\n)|[\u2028\u2029]/.test(original);
      return [
        {
          number: index + 1,
          url: fileSystem.realpathSync(file.path),
          isMapped: file.positions.kind === "mapped",
          lines: new Map(
            file.positions.kind === "mapped" && isSplit
              ? original
                  .split(/\r?\n/)
                  .flatMap((line, position) =>
                    /^[\t\x20-\x7e]*$/.test(line) && (isEntry || line.includes("Error"))
                      ? [[position + 1, line] as const]
                      : [],
                  )
              : [],
          ),
          sites: new Map(),
        },
      ];
    }
    const fileText = isEntry
      ? text
      : getCompiledText(file.path, fileSystem.readFileSync(file.path, "utf8"), system);
    const parsed = isEntry ? sourceFile : parseFile(file.path, fileText);
    const fileLines = isEntry
      ? lines
      : (isStrippedTypeScript(file.path, system) ? stripTypes(parsed) : fileText).split(
          /\r\n|[\n\r\u2028\u2029]/,
        );
    const fileUrl = isEntry
      ? url
      : file.kind === "module" || /\.[cm]?ts$/.test(file.path)
        ? pathToFileURL(fileSystem.realpathSync(file.path)).href
        : fileSystem.realpathSync(file.path);
    const throws: ThrowStatement[] = [];
    const collect = (node: Node): void => {
      if (ts.isThrowStatement(node)) throws.push(node);
      ts.forEachChild(node, collect);
    };
    collect(parsed);
    const getFileLocation = getLocationIn(fileUrl, fileLines, parsed);
    return [
      {
        number: index + 1,
        url: fileUrl,
        isMapped: false,
        lines: new Map(
          fileLines.flatMap((line, position) =>
            isEntry || line.includes("Error") ? [[position + 1, line] as const] : [],
          ),
        ),
        sites: new Map(
          (isEntry ? isModule : file.kind === "module")
            ? []
            : throws.flatMap((statement, position) => {
                const location = getFileLocation(statement);
                return location === undefined ? [] : [[position + 1, location] as const];
              }),
        ),
      },
    ];
  };
  const awaits: Node[] = [];
  const collectAwaits = (node: Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (
      ts.isAwaitExpression(node) ||
      (ts.isForOfStatement(node) && node.awaitModifier !== undefined) ||
      (ts.isVariableDeclarationList(node) &&
        (node.flags & ts.NodeFlags.AwaitUsing) === ts.NodeFlags.AwaitUsing)
    ) {
      awaits.push(node);
    }
    ts.forEachChild(node, collectAwaits);
  };
  collectAwaits(sourceFile);
  const awaited = awaits.length === 1 && runner === "node" ? getLocation(awaits[0]) : undefined;
  const unsettledText = awaited === undefined ? undefined : `${UNSETTLED_AWAIT_WARNING}${awaited}`;
  if (!isScript(sourceFile)) rejectModuleEntry(source, path, system);
  const model = isScript(sourceFile)
    ? undefined
    : (await import("../typescript/spec/model")).compileModelToJsTla(
        source,
        path,
        runtime,
        undefined,
        true,
        setBound,
        system,
        isStrictThrows,
        heldExports,
      );
  const isScriptFile = model === undefined || model.isScript;
  const spec =
    model !== undefined && !model.isScript
      ? model
      : compileToJsTla(
          source,
          path,
          runtime,
          true,
          {
            steps: (files) =>
              getJsTlaScriptSteps(
                files.flatMap(getNodeFile),
                unsettledText,
                files.some((file) => (file.missingRequires?.size ?? 0) > 0),
              ),
            entries: [],
          },
          system,
        );
  return {
    path,
    specPath: join(dirname(path), `${spec.name}.tla`),
    source: spec.source,
    config: spec.config,
    loadModule: spec.loadModule,
    preparedModules: spec.preparedModules,
    isScript: isScriptFile,
    notes: model?.notes ?? [],
    warnings: await getTypelessWarnings(path, text, spec.typelessModules, system),
    exportCounts: getExportCounts(sourceFile, model),
    frame: model?.isScript === false ? model.frame : undefined,
    exportTables: model?.isScript === false ? model.exportTables : undefined,
  };
};

const compileRejection = async (path: string, error: TlaStrippingError) => {
  const ts = (await import("@typescript/typescript6")).default;
  const text = fileSystem.readFileSync(path, "utf8");
  const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const start = sourceFile.getLineAndCharacterOfPosition(error.start);
  const end = sourceFile.getLineAndCharacterOfPosition(error.end);
  const lines = text.split(/\r\n|[\n\r\u2028\u2029]/);
  const isModule =
    ts.getImpliedNodeFormatForFile(path, undefined, ts.sys, {
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
    }) === ts.ModuleKind.ESNext;
  const shown = [
    ...(start.line > 0 ? [lines[start.line - 1]] : []),
    lines[start.line],
    `${lines[start.line].slice(0, start.character).replace(/[^\t]/g, " ")}${"^".repeat(end.character - start.character)}`,
    ...(start.line + 2 < lines.length || (lines[start.line + 1] ?? "") !== ""
      ? [lines[start.line + 1]]
      : []),
  ];
  const message = `${pathToFileURL(fileSystem.realpathSync(path)).href}:${start.line + 1}\n${shown.join("\n")}\n\nSyntaxError [${error.code}]: ${error.reason} {\n  code: '${error.code}'\n}`;
  if (
    isModule ||
    fileSystem.realpathSync(error.fileName) !== fileSystem.realpathSync(path) ||
    start.line !== end.line ||
    !isNodeText(message)
  ) {
    throw error;
  }
  return compileNodeExit(path, message);
};

const compileNodeExit = async (path: string, stderr: string) => {
  const { compileToJsTla } = await import("../typescript/spec/compile");
  const spec = compileToJsTla("", path, await getJsTlaRuntime(), false, {
    steps: `VARIABLE programDone\nInit == Assert(FALSE, ${getTlaString(stderr)}) /\\ programDone = TRUE\nNext == UNCHANGED programDone`,
    entries: [],
  });
  return {
    path,
    specPath: join(dirname(path), `${spec.name}.tla`),
    source: spec.source,
    config: spec.config,
    loadModule: spec.loadModule,
    preparedModules: spec.preparedModules,
    isScript: true,
    isPrepared: true,
    notes: [],
  };
};

const LARGE_PROGRAM_DEFINITIONS = 1000;
const PROGRAM_WORKERS = 4;

export const getProgramWorkers = (compiled: CompiledInput) => {
  const code = compiled.preparedModules.find((prepared) => prepared.name === "ProgramCode");
  const heaps = Math.floor(totalmem() / getHeapStatistics().heap_size_limit) - 1;
  return compiled.base === undefined &&
    (code?.module.definitions.length ?? 0) >= LARGE_PROGRAM_DEFINITIONS
    ? Math.max(1, Math.min(PROGRAM_WORKERS, availableParallelism(), heaps))
    : 1;
};

const compileLinkFailure = async (path: string, error: TlaLinkError, runner: Runner) => {
  const { getCompiledText } = await import("../typescript/program");
  const { getHostSystem } = await import("../typescript/system");
  const system = getHostSystem(await getProgramRunner(runner));
  const warnings = await getTypelessWarnings(
    path,
    getCompiledText(path, fileSystem.readFileSync(path, "utf8"), system),
    error.typelessModules,
    system,
  );
  return { ...(await compileNodeExit(path, error.stderr)), warnings };
};

const compileCommonJsLoadFailure = async (path: string, error: TlaCommonJsLoadError) => {
  const ts = (await import("@typescript/typescript6")).default;
  const { getCompiledText } = await import("../typescript/program");
  const { stripTypes } = await import("../typescript/spec/strip-types");
  const { getCommonJsErrorSource } = await import("../typescript/early-errors");
  const realPath = fileSystem.realpathSync(path);
  const text = getCompiledText(path, fileSystem.readFileSync(path, "utf8"));
  const source = getCommonJsErrorSource(
    realPath,
    /\.[cm]?ts$/.test(path)
      ? stripTypes(ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true))
      : text,
  );
  if (source === undefined || !isNodeText(source)) throw error;
  return {
    ...(await compileNodeExit(path, source)),
    warnings: [
      {
        message: `Failed to load the ES module: ${realPath}. Make sure to set "type": "module" in the nearest package.json file or use the .mjs extension.`,
        code: undefined,
      },
    ],
  };
};

const TSX_SCRIPT = /(?:^|[\s;&|(])(?:tsx|--import[= ]tsx(?:\/esm)?)(?=[\s;&|)]|$)/;

const readManifest = (path: string) => {
  try {
    const parsed: unknown = JSON.parse(fileSystem.readFileSync(path, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? new Map(Object.entries(parsed))
      : undefined;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return undefined;
  }
};

const getEntries = (value: unknown) =>
  typeof value === "object" && value !== null ? Object.entries(value) : [];

const isTsxManifest = (path: string) => {
  const manifest = readManifest(path);
  return (
    manifest !== undefined &&
    ["dependencies", "devDependencies"].some((field) =>
      getEntries(manifest.get(field)).some((entry) => entry[0] === "tsx"),
    ) &&
    getEntries(manifest.get("scripts")).some(
      (entry) => typeof entry[1] === "string" && TSX_SCRIPT.test(entry[1]),
    )
  );
};

const getManifests = (directory: string): string[] => {
  const manifest = join(directory, "package.json");
  const parent = dirname(directory);
  const found = fileSystem.existsSync(manifest) ? [manifest] : [];
  return parent === directory ? found : [...found, ...getManifests(parent)];
};

const isWorkspaceRoot = (manifest: string) =>
  fileSystem.existsSync(join(dirname(manifest), "pnpm-workspace.yaml")) ||
  readManifest(manifest)?.has("workspaces") === true;

const getBundlerSetting = async (path: string, error: unknown) => {
  const ts = (await import("@typescript/typescript6")).default;
  const { getProjectCompilerOptions } = await import("../typescript/program");
  const { getHostSystem } = await import("../typescript/system");
  const { findTsxManifest } = await import("../typescript/spec/tsx");
  const system = getHostSystem();
  const options = getProjectCompilerOptions(path, system);
  if (
    options === undefined ||
    (error instanceof TlaStrippingError && options.erasableSyntaxOnly === true) ||
    findTsxManifest(system.getCurrentDirectory(), system) === undefined
  ) {
    return undefined;
  }
  const resolution = options.moduleResolution;
  const setting =
    resolution !== undefined &&
    resolution !== ts.ModuleResolutionKind.Node16 &&
    resolution !== ts.ModuleResolutionKind.NodeNext
      ? `"moduleResolution": "${ts.ModuleResolutionKind[resolution].toLowerCase()}"`
      : options.module === ts.ModuleKind.CommonJS || options.module === ts.ModuleKind.Preserve
        ? `"module": "${ts.ModuleKind[options.module].toLowerCase()}"`
        : options.paths === undefined
          ? undefined
          : `"paths"`;
  return setting === undefined ? undefined : `${String(options.configFilePath)} sets ${setting}`;
};

export const getRunner = (path: string, runtime: Exclude<Runner, "bundler"> | undefined) => {
  if (runtime !== undefined) {
    return {
      runner: runtime,
      note:
        runtime === "tsx" ? `tla-ts runs ${path} as tsx runs it, as -runtime tsx asks` : undefined,
    };
  }
  const manifests = getManifests(
    dirname(fileSystem.existsSync(path) ? fileSystem.realpathSync(path) : resolve(path)),
  );
  const manifest = [manifests.at(0), manifests.find(isWorkspaceRoot)]
    .flatMap((found) => found ?? [])
    .find(isTsxManifest);
  return manifest === undefined
    ? { runner: "node" as const, note: undefined }
    : {
        runner: "tsx" as const,
        note: `tla-ts runs ${path} as tsx runs it, which ${manifest} uses`,
      };
};

const isNodeLoadFailure = (error: unknown) =>
  error instanceof TlaStrippingError ||
  (error instanceof TlaLinkError && isNodeText(error.stderr)) ||
  error instanceof TlaCommonJsLoadError;

const compileLoadFailure = (path: string, error: unknown, runner: Runner) =>
  error instanceof TlaStrippingError
    ? compileRejection(path, error)
    : error instanceof TlaLinkError && isNodeText(error.stderr)
      ? compileLinkFailure(path, error, runner)
      : error instanceof TlaCommonJsLoadError
        ? compileCommonJsLoadFailure(path, error)
        : Promise.reject(error);

export const compileTypeScriptFile = (
  path: string,
  setBound?: number,
  isStrictThrows = false,
  runner: Runner = "node",
  heldExports?: ReadonlyMap<number, string>,
): Promise<CompiledInput> =>
  import("../typescript/program").then((program) => {
    const realPath = fileSystem.realpathSync(path);
    const resolvedPath = realPath === resolve(path) ? path : realPath;
    const compile = (innerRunner: Runner) =>
      program.shareParsedFiles([resolvedPath], () =>
        compileJsTlaEntry(resolvedPath, setBound, isStrictThrows, innerRunner, heldExports),
      );
    return compile(runner).catch(async (error: unknown) => {
      const setting =
        runner === "node" && isNodeLoadFailure(error)
          ? await getBundlerSetting(resolvedPath, error)
          : undefined;
      if (setting === undefined) return compileLoadFailure(resolvedPath, error, runner);
      const compiled = await compile("bundler").catch((bundlerError: unknown) =>
        compileLoadFailure(resolvedPath, bundlerError, "bundler"),
      );
      return {
        ...compiled,
        notes: [
          `tla-ts runs ${path} as tsx runs it, as Node can't load it as written and ${setting}, which Node doesn't follow`,
          ...compiled.notes,
        ],
      };
    });
  });

const SHARED_STEPS = `SharedRun == ApplyTo(RunProgram, InitialState)
SharedThrew == SharedRun.c.type = "throw"`;

const OWN_MODULE_HEADER = `---- MODULE ProgramModel ----
EXTENDS ProgramCode, ESCanonical
CONSTANTS TsNull, TsUndefined
`;

const SHARED_SCRIPT = `${OWN_MODULE_HEADER}VARIABLE programDone
Init == ~SharedThrew /\\ programDone = TRUE
Next == UNCHANGED programDone
====
`;

interface SharedSettings {
  maxSetSize: number | undefined;
  seed: bigint | undefined;
  fingerprintPolynomial: number | undefined;
  version: TlcVersion;
}

interface SharedFile {
  path: string;
  specPath: string;
  source: string;
  config: string;
  ownModule: string | undefined;
  isScript: boolean;
  notes: string[];
  exportCounts: ExportCounts | undefined;
  frame?: string;
}

export type SharedProgram =
  | { kind: "alone"; shown: string[] }
  | { kind: "oversize"; characters: number }
  | {
      kind: "compiled";
      characters: number;
      config: string;
      code: string;
      view: { names: readonly string[]; leaves: readonly string[] };
      files: (SharedFile | undefined)[];
      shown: string[];
    };

const getSharedLoader =
  (ownModule: string | undefined, programText: string, canonical: string) => (name: string) =>
    name === "ProgramModel"
      ? ownModule
      : name === "ProgramCode"
        ? programText
        : name === "ESCanonical"
          ? canonical
          : undefined;

export const compileSharedProgram = async (
  paths: readonly string[],
  setBound: number | undefined,
  budget: number,
  isStrictThrows = false,
): Promise<SharedProgram> => {
  const { compileToJsTla, rejectModuleEntry } = await import("../typescript/spec/compile");
  const { getAugmentedNote, getModelConstants, planModel, SHARED_MODEL_DEFINITIONS } =
    await import("../typescript/spec/model");
  const { isScript } = await import("../typescript/context");
  const { getCompiledText, parseFile } = await import("../typescript/program");
  const { getModuleFormat } = await import("../typescript/spec/resolve");
  const system = (await import("../typescript/system")).getHostSystem();
  const runtime = await getJsTlaRuntime();
  const plans = paths.map((path) => {
    const source = fileSystem.readFileSync(path, "utf8");
    const text = getCompiledText(path, source, system);
    if (isScript(parseFile(path, text))) return undefined;
    try {
      rejectModuleEntry(source, path, system);
      const plan = planModel(
        source,
        path,
        runtime,
        undefined,
        true,
        setBound,
        system,
        isStrictThrows,
      );
      if (plan.isScript) return getModuleFormat(path, text) === "module" ? plan : undefined;
      return plan.isShareable ? plan : undefined;
    } catch (error) {
      if (!(error instanceof TlaError) && !isStackOverflow(error)) throw error;
      return undefined;
    }
  });
  const members = paths.filter((_path, index) => plans[index] !== undefined);
  if (members.length < 2) return { kind: "alone", shown: [] };
  const models = plans.flatMap((plan) => (plan === undefined || plan.isScript ? [] : [plan]));
  const numbered: string[] = [];
  const views: { names: readonly string[]; leaves: readonly string[] }[] = [];
  try {
    const spec = compileToJsTla(
      members.map((path) => `import ${JSON.stringify(fileSystem.realpathSync(path))};`).join("\n"),
      join(dirname(fileSystem.realpathSync(members[0])), "tla-ts-shared.mjs"),
      {
        ...runtime,
        getView: (names, leaves) => {
          views.push({ names, leaves });
          return runtime.getView(names, leaves);
        },
      },
      true,
      {
        steps: (files) => {
          numbered.push(...files.map((file) => file.path));
          return `${SHARED_STEPS}\n${SHARED_MODEL_DEFINITIONS}`;
        },
        entries: [...new Set(models.flatMap((plan) => [...plan.entries]))],
        reads: models.flatMap((plan) => [plan.reads, plan.getSteps(1)]).join("\n"),
      },
      system,
    );
    const typeless = spec.typelessModules[0];
    if (typeless !== undefined) {
      return {
        kind: "alone",
        shown: [
          `tla-ts checks each file alone [program-stops]: tla-ts can't print the warning, with Node's process id, that Node prints where it reads ${typeless.path} as an ES module by its syntax, as ${typeless.manifest} names no type`,
        ],
      };
    }
    const code = spec.loadModule("ProgramCode") ?? "";
    if (code.length > budget) return { kind: "oversize", characters: code.length };
    const shown = paths.flatMap((path, index) =>
      plans[index]?.isAugmented === true ? [getAugmentedNote(path)] : [],
    );
    const files = paths.map((path, index): SharedFile | undefined => {
      const plan = plans[index];
      if (plan === undefined) return undefined;
      if (plan.isScript) {
        return {
          path,
          specPath: join(dirname(path), `${spec.name}.tla`),
          source: spec.source.replace(
            ", ProgramCode\n",
            ", ProgramCode, ESCanonical, ProgramModel\n",
          ),
          config: [...getModelConstants(spec.config), "INIT Init", "NEXT Next", ""].join("\n"),
          ownModule: SHARED_SCRIPT,
          isScript: true,
          notes: plan.notes,
          exportCounts: plan.exportCounts,
        };
      }
      const target = fileSystem.realpathSync(path);
      const file = numbered.findIndex(
        (other) => fileSystem.existsSync(other) && fileSystem.realpathSync(other) === target,
      );
      if (!plan.getSteps(file + 1).includes(SHARED_MODEL_DEFINITIONS)) {
        shown.push(
          `tla-ts checks ${basename(path)} alone [model-definitions]: its model defines CallBuiltin's substitute other than its group's program does`,
        );
        return undefined;
      }
      const model = plan.finish(spec, file + 1);
      return {
        path,
        specPath: join(dirname(path), `${model.name}.tla`),
        source: model.source,
        config: model.config,
        ownModule: model.loadModule("ProgramModel"),
        isScript: false,
        notes: model.notes,
        exportCounts: model.exportCounts,
        frame: model.frame,
      };
    });
    return {
      kind: "compiled",
      characters: code.length,
      config: spec.config,
      code,
      view: views[0],
      files,
      shown,
    };
  } catch (error) {
    if (!(error instanceof TlaError)) throw error;
    return {
      kind: "alone",
      shown: [`tla-ts checks each file alone [program-stops]: ${error.message}`],
    };
  }
};

export const compileSharedFiles = async (
  program: Exclude<SharedProgram, { kind: "oversize" }>,
  settings: SharedSettings,
): Promise<(CompiledInput | undefined)[]> => {
  const { prepareProgram } = await import("../typescript/spec/prepare");
  const { CANONICAL_MODULE } = await import("../typescript/spec/canonical");
  const { createCheckBase } = await import("../search");
  const { createTlcOrder } = await import("../tlc/order");
  if (program.kind === "alone") {
    for (const line of program.shown) console.log(line);
    return [];
  }
  const runtime = await getJsTlaRuntime();
  const getConstants = (config: string) =>
    config.split("\n").filter((line) => line.startsWith("CONSTANT"));
  const getBase = (sample: CompiledInput) => {
    const config = parseConfig([...getConstants(sample.config), ""].join("\n"));
    const base = (() => {
      try {
        return createCheckBase(
          config,
          {
            source: sample.source,
            loadModule: (name) =>
              name === "ProgramModel" ? `${OWN_MODULE_HEADER}====\n` : sample.loadModule(name),
            preparedModules: sample.preparedModules,
            ...settings,
          },
          "ProgramModel",
        );
      } catch (error) {
        if (!(error instanceof TlaSharedBaseError)) throw error;
        console.log(`tla-ts checks each file alone [${error.code}]: ${error.message}`);
        return undefined;
      }
    })();
    if (base === undefined) return undefined;
    const threw = base.environment.link.definitions.get(`SharedThrew${KEY_SEPARATOR}ProgramCode`);
    const id = threw === undefined ? undefined : base.environment.facts.ids.get(threw);
    if (id === undefined || base.environment.startupValues[id] !== false) {
      throw new TlaSharedBaseError("program-throws", "their shared program throws as it loads");
    }
    return base;
  };
  const getRanked = (input: CompiledInput, base: CheckBase) => {
    const ranked = new Map<string, number>();
    for (const text of [
      ...createTlcOrder(input.source, input.loadModule, input.preparedModules).getStringOrder(
        parseConfig(input.config),
        [],
        [],
      ),
      ...base.strings,
    ]) {
      if (!ranked.has(text)) ranked.set(text, ranked.size);
    }
    return ranked;
  };
  const getAloneReason = (
    input: CompiledInput,
    base: CheckBase,
    constants: string[],
    ranked: ReadonlyMap<string, number>,
  ) => {
    if (getConstants(input.config).join("\n") !== constants.join("\n")) {
      return ["config", "its config's CONSTANT lines differ from the group's"];
    }
    const strings = new Set(base.strings);
    const order = [...ranked.keys()].filter((text) => base.valueStrings.has(text));
    const baseOrder = base.strings.filter((text) => base.valueStrings.has(text));
    if (order.some((text, index) => text !== baseOrder[index])) {
      return ["strings", "its strings rank those of its group's values in another order"];
    }
    const valueNames = parseConfig(input.config).constants.flatMap((constant) =>
      constant.value.kind === "ModelValue" ? [constant.value.name] : [],
    );
    if (
      valueNames.some(
        (name) => strings.has(name) && ranked.get(name) !== base.strings.indexOf(name),
      )
    ) {
      return ["model-values", "its model values rank other than the group's"];
    }
    return undefined;
  };
  try {
    const shared = [...runtime.modules, runtime.getView(program.view.names, program.view.leaves)];
    const loadProgram = (name: string) => (name === "ProgramCode" ? program.code : undefined);
    const preparedModules = [
      ...shared,
      prepareProgram({ config: program.config, loadModule: loadProgram, preparedModules: shared }),
      ...["ESCanonical"].flatMap((name) => runtime.getExtension(name) ?? []),
    ];
    for (const line of program.shown) console.log(line);
    const inputs = program.files.map((file): CompiledInput | undefined =>
      file === undefined
        ? undefined
        : {
            path: file.path,
            specPath: file.specPath,
            source: file.source,
            config: file.config,
            loadModule: getSharedLoader(file.ownModule, program.code, CANONICAL_MODULE),
            preparedModules,
            isScript: file.isScript,
            notes: file.notes,
            exportCounts: file.exportCounts,
            frame: file.frame,
          },
    );
    const sample = inputs.find((input) => input !== undefined);
    if (sample === undefined) return inputs;
    const base = getBase(sample);
    if (base === undefined) return inputs;
    const constants = getConstants(sample.config);
    return inputs.map((input) => {
      if (input === undefined) return undefined;
      const ranked = getRanked(input, base);
      const reason = getAloneReason(input, base, constants, ranked);
      if (reason === undefined) return { ...input, base, strings: [...ranked.keys()] };
      console.log(`tla-ts checks ${basename(input.path)} alone [${reason[0]}]: ${reason[1]}`);
      return input;
    });
  } catch (error) {
    if (!(error instanceof TlaError)) throw error;
    const code = error instanceof TlaSharedBaseError ? error.code : "program-stops";
    console.log(`tla-ts checks each file alone [${code}]: ${error.message}`);
    return [];
  }
};
