import { CODE_KINDS } from "../../lazy-body";
import ts from "@typescript/typescript6";
import { getModuleUnitLocation } from "../../ast";
import { convertStreamToBinary, encodeGraph } from "../../graph-codec";
import {
  TlaCommonJsLoadError,
  TlaLinkError,
  TlaStrippingError,
  TlaTakenNameError,
  TlaTypeScriptError,
  type TypelessModule,
} from "../../errors";
import { isErrorNamed } from "../../realm-checks";
import {
  createModulesParser,
  getModuleSyntaxError,
  getNodeParses,
  hasPortedEarlyError,
  isScriptRejected,
  markVmAcceptedScript,
  rejectEarlyErrors,
  rejectScriptEarlyErrors,
  WITH_STATEMENT_CANDIDATE,
} from "../early-errors";
import { isDeadCode, isProcessDeclared } from "../common-js";
import { ASSERT_BUILTINS, ASSERT_CONFIG, ASSERT_DEFINITIONS, HOOK_NAME } from "./assert-hooks";
import { getManifestPath, pathToFileURL } from "../../paths";
import { findTimerValue } from "../context";
import { getCompiledText, getRunProgram, getRunSourceFile, parseFile } from "../program";
import {
  createModuleResolver,
  getModuleFormat,
  getStaticModuleFormat,
  getTypelessManifest,
  getTypeModuleManifests,
  hasModuleSyntax,
  isLinkedSyncEntry,
  isTypelessModule,
  resolveTypedModule,
  type ResolutionFailure,
} from "./resolve";
import {
  formatHostProcessDef,
  type HostEnvironment,
  getHostProcessKeyFromHost,
  getProcessExports,
  patchProgramHostProcess,
} from "../host-env";
import { getHostSystem, type LearnedLibrary, type ProgramSystem } from "../system";
import type { PreparedModule } from "../../tlc/order";
import { isMisread, isSourceImport, readJavaScript } from "./javascript-syntax";
import { decodeCodeUnits, formatValue, getSequenceElements, type Value } from "../../values";
import {
  CLOCK_BUILTINS,
  CLOCK_LOOKUPS,
  hasUntakenTime,
  NANOSECOND_CONFIG,
  NANOSECOND_DEFINITIONS,
} from "./clock";
import { foldNames, getCallBuiltin, HOOKS } from "./library";
import {
  AGENT_CONFIG,
  CONFIG,
  getRoot,
  type JsTlaRuntime,
  ROOT,
  SCRIPT_STEPS,
} from "./prepare-fast";
import { type HostRealm, isBuiltinModule, isReferenceNode } from "./realm";
import { getHostLocale, getHostRealmFacts, getLocaleEntry, LOCALE_METHODS } from "./host-locale";
import { getHostIntlDataSync } from "./host-intl-loader";
import { defineHostTimeZone } from "./time-zone-code";
import { TICK_BUILTINS, TICK_CONFIG, TICK_DEFINITIONS } from "./tick";
import { getTimerCustomDefinitions, isTimerValueRead, TIMER_CUSTOM_BUILTINS } from "./timers";
import type { Expression, SourceRange } from "../../ast";
import { parenthesizedRanges } from "../../parser";
import {
  type CodeDefinition,
  CodeShapes,
  forEachBodyName,
  forEachTextName,
  layOutModule,
  getStoredCodeLength,
  getStoredLengthUpperBound,
  materializeCode,
  materializeDefinition,
  printCode,
  walkCode,
} from "./code-tree";
import {
  apply,
  applyStatic1,
  caseOf,
  type CodeNode,
  type CodeStore,
  codeUnits,
  codeUnitsId,
  createStoredWalker,
  defineOperator,
  defineOperator0Id,
  getCodeStore,
  getNumber,
  INLINE_PLACEMENT,
  installCodeStore,
  isCodeUnitText,
  numeral,
  onLine,
  recordOf,
  setOf,
  ref,
  StoredShapes,
  TEXT_STR,
  tuple,
  withInnerLines,
} from "./code-store";
import { layOutLazyProgramCode, layOutProgramCode } from "./program-code";
import { getEncodedUnits, getUnitsOf, getUnitsText } from "./units";
import { parseCommonJs } from "./cjs-lexer";
import { findPackageNames, getNamingPackage, hasClickHandler } from "./dom-names";
import { buildDomDefinitions, COORDINATES, DOM_MODULE, type DomTables } from "./react";
import { pruneModuleGraph } from "./tree-shake";
import { IO_MODEL, IO_MODULE } from "./io";
import { NODE_IMPORT } from "./node-import";
import {
  type FileWarning,
  isHostProcess,
  isUsing,
  type ProgramFile,
  type ProgramRegion,
  specialize,
} from "./specialize";
import { stripTypes } from "./strip-types";
import { TYPE_CHECK_REPLACEMENTS, type ProgramTypeChecks } from "./type-checks";
import { BUFFER_BINDING, BUFFER_BINDING_PRIMORDIALS } from "./buffer-binding";
import {
  STRING_DECODER_BINDING,
  STRING_DECODER_BINDING_PRIMORDIALS,
} from "./string-decoder-binding";
import {
  BLOB_DEFINITION,
  getNodeGlobalNames,
  getNodeGlobalsDefinitions,
  NODE_GLOBALS,
  NODE_GLOBALS_BUILTINS,
  URL_BUILTINS,
} from "./node-globals";
import { STREAM_BUILTINS, STREAM_DEFINITIONS } from "./stream";
import {
  getUnreadDescriptor,
  getUnreadExport,
  getUnreadGetter,
  hasUnreadDescriptor,
  UNREAD_CONFIG,
  UNREAD_DEFINITION,
  UNREAD_MEMBER_BUILTINS,
  UNREAD_MEMBER_CONFIG,
  UNREAD_MEMBER_DEFINITIONS,
} from "./unread-exports";
import { ZLIB_BUILTINS, ZLIB_CONFIG, ZLIB_DEFINITIONS } from "./zlib";
import { getOrderDefinitions, getOrderedSteps, getOrderView, ORDER_VIEW } from "./zlib-order";
import { UTIL_BINDINGS, UTIL_BINDING_PRIMORDIALS } from "./util-binding";
import {
  type EvalKey,
  type EvalParse,
  type FunctionKey,
  type FunctionParse,
  getEvalDefinitions,
  getEvalSources,
  getAgentDefinitions,
  getLearnedSource,
  hasEvalOrFunctionCalls,
  LEARN_EVAL,
  type LearnedSource,
} from "./eval-code";
import { getEntryFrames } from "./entry-frames";
import {
  getInlineEntries,
  getPageDefinitions,
  getPageHandlers,
  getPageScripts,
  getScriptStarts,
  isPageTimed,
  type Page,
} from "./page";
import { getConstantString, isNamingGlobal, isReadingAnyGlobal } from "./global-object";
import { getEnvironmentReads } from "./environment-reads";
import { getHostIntl, getIntlAnswer, serializeFileLiterals } from "./intl";
import { suspendDefinitions } from "./suspend";
import { getLeastLengths, isStoredNumbers } from "./least-length";
import { getHeapLimitMb } from "../../worker";
import { DATE_VALUES, STRING_VALUES } from "./frame";
import { getModuleBlocks, getModuleId, getModuleKeys } from "./module-order";
import {
  areModuleUnitsEnabled,
  type CompiledProgramImage,
  computeFileMetaKey,
  hashString,
  isDiskUnitCacheEnabled,
  loadCompiledProgramImage,
  loadParsedFileMeta,
  type ParsedFileMeta,
  type ParsedFileSpecifier,
  saveCompiledProgramImage,
  saveParsedFileMeta,
  UNIT_FORMAT_VERSION,
} from "./module-unit";

const IS_NOT_MODULE = false;
const IS_REQUIRE = true;
const IS_NOT_REQUIRE = false;

const {
  isArrayBindingPattern,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isClassLike,
  isConditionalExpression,
  isExportDeclaration,
  isExpressionStatement,
  isExternalModule,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isIfStatement,
  isImportDeclaration,
  isIterationStatement,
  isNamedExports,
  isNamedImports,
  isNamespaceExport,
  isNamespaceImport,
  isOptionalChain,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isReturnStatement,
  isStringLiteral,
  isStringLiteralLike,
  isSwitchStatement,
  isTryStatement,
  isVariableStatement,
  isWithStatement,
} = ts;

const SK = ts.SyntaxKind;
const NF = ts.NodeFlags;
const forEachChild = ts.forEachChild;

export interface JsTlaEntryCacheInfo {
  readonly programImageKey: string;
  readonly hasProcessWord: boolean;
  readonly hostProcessKey: string;
  readonly navigatorKey: string;
  readonly envReads: readonly (readonly [string, string | undefined])[];
}

export interface JsTlaSpec {
  name: string;
  source: string;
  config: string;
  regions: ProgramRegion[];
  loadModule: (name: string) => string | undefined;
  preparedModules: PreparedModule[];
  codeLength: number;
  typelessModules: readonly TypelessModule[];
  serviceFiles: readonly ProgramFile[];
  notes: readonly string[];
  learnKeys: (keys: readonly (Value | undefined)[]) => JsTlaSpec;
  answerHost: ((key: Value) => string | undefined) | undefined;
  orderView: string | undefined;
  entryCache?: JsTlaEntryCacheInfo;
}

export interface WebLibrary {
  families: readonly string[];
  internalKeys: readonly string[];
  config: readonly string[];
}

interface JsTlaSteps {
  steps: string | ((files: readonly ProgramFile[], fileIds: readonly number[]) => string);
  entries: readonly string[];
  reads?: string;
  isTest262Host?: boolean;
  agentSteps?: string;
  // Defines Node's process where a script reads it, as a model that runs as a script needs.
  hasProcess?: boolean;
  isStrict?: boolean;
  // The entry's source is the JavaScript that Node runs, compiled and with its types stripped.
  isCompiled?: boolean;
  candidates?: readonly string[];
  extensions?: readonly string[];
  /** ESDom's built-in families and the property names it reads, with the page that runs in its Window. */
  web?: WebLibrary & { page: Page };
  assumptions?: readonly string[];
  typeChecks?: ProgramTypeChecks;
  domModel?: (packageCoordinates: readonly string[]) => string;
  domTables?: DomTables;
  /** Content fingerprint of any TLA.refines targets (.tla/.cfg/.tla.ts) for cache invalidation. */
  refinementKey?: string;
  /** Resolves tla-ts:io, whose requests a service's model completes. */
  isService?: boolean;
}

const AGENT_CALLS = new Map([
  ["CallNamedAt", "AgentCallNamedAt"],
  ["CallArgumentsAt", "AgentCallArgumentsAt"],
  ["DirectEval", "AgentDirectEval"],
]);

const MOST_BROWSER_CODE_CHARACTERS = 55_000_000;
const CODE_CHARACTERS_PER_HEAP_MB = 13_120;
const CHARACTERS_PER_NODE = 5;

interface UnitsSequence {
  kind: "units" | "numbers";
  key: string;
  length: number;
  uses: number;
  nameId: number;
}

const getSequenceBody = (sequence: UnitsSequence) => {
  const value = sequence.key;
  if (sequence.kind === "numbers") {
    return tuple(
      value
        .slice(2, -2)
        .split(", ")
        .map((text) => numeral(Number(text))),
    );
  }
  return getEncodedUnits(value);
};

const MAX_INLINE_UNITS = 3;

const isInlined = (sequence: UnitsSequence) =>
  sequence.uses === 1 && sequence.length <= MAX_INLINE_UNITS;

const createUnitsNames = () => {
  const sequences = {
    units: new Map<string, UnitsSequence>(),
    numbers: new Map<string, UnitsSequence>(),
  };
  const names = new Map<UnitsSequence, string>();
  const baseAssignedNames = new Map<UnitsSequence, string>();
  let baseUnits: CompactUnitsBase | undefined;
  let baseOrigTextCount = 0;
  let baseNamedCount = 0;
  const getSequence = (input: string | readonly string[]) => {
    const value =
      typeof input !== "string" && input.every(isCodeUnitText)
        ? decodeCodeUnits(input.map(Number))
        : input;
    const kind = typeof value === "string" ? "units" : "numbers";
    const key = typeof value === "string" ? value : `<<${value.join(", ")}>>`;
    const known = sequences[kind].get(key);
    if (known !== undefined) return known;
    if (baseUnits !== undefined) {
      const baseEntry = baseUnits[kind].get(key);
      if (baseEntry !== undefined) {
        const seq: UnitsSequence = {
          kind,
          key,
          length: baseEntry.length,
          uses: baseEntry.uses,
          nameId: baseEntry.nameIdOffset >= 0 ? baseOrigTextCount + baseEntry.nameIdOffset : -1,
        };
        sequences[kind].set(key, seq);
        if (baseEntry.name !== undefined) baseAssignedNames.set(seq, baseEntry.name);
        return seq;
      }
    }
    const sequence: UnitsSequence = { kind, key, length: value.length, uses: 0, nameId: -1 };
    sequences[kind].set(key, sequence);
    return sequence;
  };
  const getName = (sequence: UnitsSequence) => {
    const fromBase = baseAssignedNames.get(sequence);
    if (fromBase !== undefined) return fromBase;
    const known = names.get(sequence);
    if (known !== undefined) return known;
    const name = `Units${baseNamedCount + names.size + 1}`;
    names.set(sequence, name);
    return name;
  };
  const renameText = (text: string) => {
    let open = text.indexOf("<<");
    if (open === -1) return text;
    const len = text.length;
    const store = getCodeStore();
    let out = "";
    let last = 0;
    while (open !== -1) {
      let j = open + 2;
      if (j < len) {
        const c0 = text.charCodeAt(j);
        if (c0 >= 48 && c0 <= 57) {
          const parts: string[] = [];
          let ok = false;
          for (;;) {
            const dStart = j;
            while (j < len) {
              const dc = text.charCodeAt(j);
              if (dc >= 48 && dc <= 57) j++;
              else break;
            }
            if (j === dStart) break;
            parts.push(text.slice(dStart, j));
            if (j + 1 < len && text.charCodeAt(j) === 62 && text.charCodeAt(j + 1) === 62) {
              j += 2;
              ok = true;
              break;
            }
            if (j + 1 < len && text.charCodeAt(j) === 44 && text.charCodeAt(j + 1) === 32) {
              j += 2;
              continue;
            }
            break;
          }
          if (ok) {
            const found = getSequence(parts);
            const name = getName(found);
            if (found.nameId === -1) found.nameId = store.getTextId(name);
            else if (!store.textIds.has(name)) store.textIds.set(name, found.nameId);
            out += text.slice(last, open) + name;
            last = j;
            open = text.indexOf("<<", j);
            continue;
          }
        }
      }
      open = text.indexOf("<<", open + 1);
    }
    return last === 0 ? text : out + text.slice(last);
  };
  const getDefinitions = (
    build: (name: string, code: CodeNode) => NamedDefinition,
    startIndex = 0,
  ) => {
    const store = getCodeStore();
    const effectiveStart = baseUnits !== undefined ? 0 : startIndex;
    const count = Math.max(0, names.size - effectiveStart);
    const definitions: NamedDefinition[] = [];
    definitions.length = count;
    let seen = 0;
    let index = 0;
    for (const [sequence, name] of names) {
      if (seen++ < effectiveStart) continue;
      const nameId = sequence.nameId === -1 ? store.addUniqueTextId(name) : sequence.nameId;
      sequence.nameId = nameId;
      definitions[index++] = build(name, defineOperator0Id(nameId, getSequenceBody(sequence)));
    }
    return definitions;
  };
  const snapshotBase = (origTextCount: number): CompactUnitsBase => {
    const units = new Map<string, CompactUnitsBaseEntry>();
    for (const [key, seq] of sequences.units) {
      units.set(key, {
        length: seq.length,
        uses: seq.uses,
        nameIdOffset: seq.nameId >= origTextCount ? seq.nameId - origTextCount : -1,
        name: names.get(seq),
      });
    }
    const numbers = new Map<string, CompactUnitsBaseEntry>();
    for (const [key, seq] of sequences.numbers) {
      numbers.set(key, {
        length: seq.length,
        uses: seq.uses,
        nameIdOffset: seq.nameId >= origTextCount ? seq.nameId - origTextCount : -1,
        name: names.get(seq),
      });
    }
    return { units, numbers, namedCount: names.size };
  };
  const attachBase = (base: CompactUnitsBase, currentOrigTextCount: number) => {
    baseUnits = base;
    baseOrigTextCount = currentOrigTextCount;
    baseNamedCount = base.namedCount;
  };
  const getTailNamedCount = () => names.size;
  const snapshotTailNamedFrom = (startIdx: number) => {
    const out: {
      readonly kind: "units" | "numbers";
      readonly key: string;
      readonly length: number;
      readonly name: string;
    }[] = [];
    let idx = 0;
    for (const [seq, name] of names) {
      if (idx++ < startIdx) continue;
      out.push({ kind: seq.kind, key: seq.key, length: seq.length, name });
    }
    return out;
  };
  const replayTailNamed = (
    entries: readonly {
      readonly kind: "units" | "numbers";
      readonly key: string;
      readonly length: number;
      readonly name: string;
    }[],
    store: CodeStore,
  ) => {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      let seq = sequences[entry.kind].get(entry.key);
      if (seq === undefined) {
        seq = { kind: entry.kind, key: entry.key, length: entry.length, uses: 0, nameId: -1 };
        sequences[entry.kind].set(entry.key, seq);
      }
      names.set(seq, entry.name);
      const id = store.getTextId(entry.name);
      seq.nameId = id;
    }
  };
  return {
    getSequence,
    getName,
    renameText,
    getDefinitions,
    snapshotBase,
    attachBase,
    getTailNamedCount,
    snapshotTailNamedFrom,
    replayTailNamed,
  };
};

const foldNode = (expression: Expression): Expression => {
  if (expression.kind === "Identifier" && HOOKS.has(expression.name)) {
    expression.name = `Program${expression.name}`;
  }
  if (expression.kind !== "Apply") return expression;
  const literal = expression.args[0];
  if (
    (expression.operator === "N" || expression.operator === "SV") &&
    expression.args.length === 1 &&
    literal.kind === "String"
  ) {
    const units = codeUnits(literal.value);
    return materializeCode(
      getCodeStore(),
      expression.operator === "N" ? units : apply("Str", [units]),
    );
  }
  if (HOOKS.has(expression.operator)) expression.operator = `Program${expression.operator}`;
  return expression;
};

const HOOK_NAMES = new RegExp(`\\b(?:${[...HOOKS.keys()].join("|")})\\b`, "g");

interface NamedDefinition {
  definition: CodeDefinition;
  names: string[];
  reads: string[];
  readTextIds?: number[];
  readIdsBuf?: Int32Array;
  readStart?: number;
  readEnd?: number;
}

const getTreeWords = (definition: CodeDefinition) => {
  const named: NamedDefinition = { definition, names: [], reads: [] };
  const tree = definition.tree;
  if (tree === undefined) return named;
  forEachTextName([definition.name, ...tree.params.map((param) => param.name)].join(" "), (name) =>
    named.names.push(name),
  );
  return named;
};

const visitWord = (named: NamedDefinition) => (name: string, isInString: boolean) => {
  named.names.push(name);
  if (!isInString) named.reads.push(name);
};

const getTextWords = (definition: CodeDefinition) => {
  const named: NamedDefinition = { definition, names: [], reads: [] };
  forEachTextName(definition.text ?? "", (name) => named.names.push(name));
  forEachBodyName(definition, (name, isInString) => {
    if (!isInString) named.reads.push(name);
  });
  return named;
};

interface NamedSpan {
  name: string;
  start: number;
  end: number;
}

const INLINE_UNITS_HOST_DEFS = new Set(["ProgramHostParseDate"]);

const compact = (definitions: readonly CodeDefinition[]): NamedDefinition[] => {
  const merged = new Map<string, string>();
  const firsts = new Map<string, string>();
  const shapes = new CodeShapes();
  const firstTrees = new Map<number, NamedSpan[]>();
  const rename = (text: string) =>
    text.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, (name) => merged.get(name) ?? name);
  const renameNode = (expression: Expression) => {
    if (expression.kind === "Identifier")
      expression.name = merged.get(expression.name) ?? expression.name;
    if (expression.kind === "Apply") {
      expression.operator = merged.get(expression.operator) ?? expression.operator;
    }
    return expression;
  };
  const foldAndShape = (expression: Expression) => {
    const node = renameNode(foldNode(expression));
    shapes.addNode(node);
    return node;
  };
  const folded = definitions.map((definition): CodeDefinition => {
    const name = HOOKS.has(definition.name) ? `Program${definition.name}` : definition.name;
    if (definition.tree === undefined) {
      const text = foldNames(
        (definition.text ?? "").replace(HOOK_NAMES, (hook) => `Program${hook}`),
      );
      if (!HOOKS.has(name.replace(/^Program/, ""))) {
        // oxlint-disable-next-line tla-ts/no-joined-keys -- the arity is a number, so it ends at the space
        const key = `${definition.arity} ${rename(text).slice(name.length)}`;
        const first = firsts.get(key);
        if (first === undefined) firsts.set(key, name);
        else merged.set(name, first);
      }
      return { name, arity: definition.arity, text };
    }
    const tree = { ...definition.tree, name };
    if (HOOKS.has(name.replace(/^Program/, ""))) {
      tree.body = walkCode(tree.body, foldNode);
      return { name, arity: definition.arity, tree };
    }
    const start = shapes.length;
    shapes.addHead(tree);
    tree.body = walkCode(tree.body, foldAndShape);
    const hash = shapes.getHash(start);
    const candidates = firstTrees.get(hash);
    const first = candidates?.find((candidate) =>
      shapes.isSame(candidate.start, candidate.end, start, shapes.length),
    );
    if (first !== undefined) {
      merged.set(name, first.name);
      shapes.length = start;
    } else {
      const shape = { name, start, end: shapes.length };
      if (candidates === undefined) firstTrees.set(hash, [shape]);
      else candidates.push(shape);
    }
    return { name, arity: definition.arity, tree };
  });
  const unitsNames = createUnitsNames();
  const getTreeSequence = (expression: Expression) => {
    if (
      expression.kind !== "Tuple" ||
      expression.elements.length === 0 ||
      !expression.elements.every((element) => element.kind === "Number")
    )
      return undefined;
    return unitsNames.getSequence(
      expression.elements.map((element) => element.text ?? String(element.value)),
    );
  };
  const keptDefinitions = folded.filter((definition) => !merged.has(definition.name));
  for (const definition of keptDefinitions) {
    if (definition.tree === undefined || INLINE_UNITS_HOST_DEFS.has(definition.name)) continue;
    walkCode(definition.tree.body, (expression) => {
      const sequence = getTreeSequence(expression);
      if (sequence !== undefined) sequence.uses++;
      return expression;
    });
  }
  const renameUnits = (expression: Expression) => {
    const sequence = getTreeSequence(expression);
    return sequence !== undefined && !isInlined(sequence)
      ? materializeCode(getCodeStore(), ref(unitsNames.getName(sequence)))
      : renameNode(expression);
  };
  const kept = keptDefinitions.map((definition) => {
    const tree = definition.tree;
    if (tree !== undefined) {
      const named = getTreeWords(definition);
      tree.body = walkCode(
        tree.body,
        INLINE_UNITS_HOST_DEFS.has(definition.name) ? renameNode : renameUnits,
        visitWord(named),
      );
      return named;
    }
    return getTextWords({
      ...definition,
      text: unitsNames.renameText(rename(definition.text ?? "")),
    });
  });
  return [
    ...unitsNames.getDefinitions((name, code) => {
      const tree = materializeDefinition(getCodeStore(), code);
      const named = getTreeWords({ name, arity: 0, tree });
      walkCode(tree.body, keepNode, visitWord(named));
      return named;
    }),
    ...kept,
  ];
};

const isSimpleCapitalWord = (text: string): boolean => {
  const first = text.charCodeAt(0);
  if (first < 65 || first > 90) return false;
  for (let index = 1; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (
      !(
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        (code >= 48 && code <= 57) ||
        code === 95
      )
    ) {
      return false;
    }
  }
  return true;
};

const addWordNames = (text: string, out: string[]) => {
  if (text.length === 0) return;
  const first = text.charCodeAt(0);
  if (first >= 65 && first <= 90 && isSimpleCapitalWord(text)) {
    out.push(text);
    return;
  }
  if ((first >= 97 && first <= 122) || first === 95) {
    let isSimple = true;
    for (let index = 1; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (
        !(
          (code >= 65 && code <= 90) ||
          (code >= 97 && code <= 122) ||
          (code >= 48 && code <= 57) ||
          code === 95
        )
      ) {
        isSimple = false;
        break;
      }
    }
    if (isSimple) return;
  }
  forEachTextName(text, (name) => out.push(name));
};

const getStoredWords = (store: CodeStore, definition: CodeDefinition) => {
  const named: NamedDefinition = { definition, names: [], reads: [] };
  const code = definition.code;
  if (code === undefined) return named;
  addWordNames(definition.name, named.names);
  const first = store.firsts[code];
  const params = store.counts[code] - 1;
  for (let param = 0; param < params; param++) {
    addWordNames(store.texts[store.names[store.operands[first + param]]], named.names);
  }
  return named;
};

interface CollectedNames {
  list: string[];
  add: (name: string) => void;
  lengthUpperBound?: number;
  promotedCount?: number;
  prefixUnitsCount?: number;
  totalUnitsCount?: number;
  keptPrefixCount?: number;
  prefixSnap?: CompactPrefixSnapshot;
  prefixCollectedCount?: number;
}

interface IntlTextTemplate {
  readonly chunks: readonly string[];
  readonly seqParts: readonly (readonly string[])[];
  readonly bodyNames: readonly string[];
  readonly baseReads: readonly string[];
}

const INTL_TEXT_DEF_NAME_RE = /^Intl(?:Table|Shared|Learned)\d+$/;
const MAX_INTL_TEXT_TEMPLATE_CACHE = 4096;
const intlTextTemplateCache = new Map<string, IntlTextTemplate>();

const isWordCharCode = (ch: number): boolean =>
  (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 57) || ch === 95;

const getIntlBodyTemplate = (body: string): IntlTextTemplate => {
  const hit = intlTextTemplateCache.get(body);
  if (hit !== undefined) {
    intlTextTemplateCache.delete(body);
    intlTextTemplateCache.set(body, hit);
    return hit;
  }
  const chunks: string[] = [];
  const seqParts: string[][] = [];
  const seenNames = new Set<string>();
  const bodyNames: string[] = [];
  const seenReads = new Set<string>();
  const baseReads: string[] = [];
  const addName = (name: string, options: { isInString: boolean }) => {
    if (!seenNames.has(name)) {
      seenNames.add(name);
      bodyNames.push(name);
    }
    if (!options.isInString && !seenReads.has(name)) {
      seenReads.add(name);
      baseReads.push(name);
    }
  };
  const len = body.length;
  let lastIndex = 0;
  let i = 0;
  while (i < len) {
    const ch = body.charCodeAt(i);
    // String literal "..."
    if (ch === 34) {
      i++;
      while (i < len) {
        const c = body.charCodeAt(i);
        if (c === 92) {
          i += 2;
          continue;
        }
        if (c === 34) {
          i++;
          break;
        }
        if (c >= 65 && c <= 90 && (i === 0 || !isWordCharCode(body.charCodeAt(i - 1)))) {
          const start = i;
          i++;
          while (i < len && isWordCharCode(body.charCodeAt(i))) i++;
          addName(body.slice(start, i), { isInString: true });
          continue;
        }
        i++;
      }
      continue;
    }
    // Tuple <<\d+(, \d+)*>>
    if (ch === 60 && i + 4 < len && body.charCodeAt(i + 1) === 60) {
      const firstDigit = body.charCodeAt(i + 2);
      if (firstDigit >= 48 && firstDigit <= 57) {
        let j = i + 2;
        const parts: string[] = [];
        let ok = true;
        for (;;) {
          const dStart = j;
          while (j < len) {
            const dc = body.charCodeAt(j);
            if (dc >= 48 && dc <= 57) j++;
            else break;
          }
          if (j === dStart) {
            ok = false;
            break;
          }
          parts.push(body.slice(dStart, j));
          if (j + 1 < len && body.charCodeAt(j) === 62 && body.charCodeAt(j + 1) === 62) {
            j += 2;
            break;
          }
          if (j + 1 < len && body.charCodeAt(j) === 44 && body.charCodeAt(j + 1) === 32) {
            j += 2;
            continue;
          }
          ok = false;
          break;
        }
        if (ok && parts.length > 0) {
          chunks.push(body.slice(lastIndex, i));
          seqParts.push(parts);
          lastIndex = j;
          i = j;
          continue;
        }
      }
      i += 2;
      continue;
    }
    // Capitalized identifier outside string
    if (ch >= 65 && ch <= 90 && (i === 0 || !isWordCharCode(body.charCodeAt(i - 1)))) {
      const start = i;
      i++;
      while (i < len && isWordCharCode(body.charCodeAt(i))) i++;
      addName(body.slice(start, i), { isInString: false });
      continue;
    }
    i++;
  }
  chunks.push(body.slice(lastIndex));
  const template: IntlTextTemplate = { chunks, seqParts, bodyNames, baseReads };
  if (intlTextTemplateCache.size >= MAX_INTL_TEXT_TEMPLATE_CACHE) {
    const oldest = intlTextTemplateCache.keys().next().value;
    if (oldest !== undefined) intlTextTemplateCache.delete(oldest);
  }
  intlTextTemplateCache.set(body, template);
  return template;
};

export interface CompactPrefixHint {
  readonly key: string;
  readonly defCount: number;
  readonly storeSize: number;
  readonly operandSize: number;
  readonly textCount: number;
}

interface CompactUnitsBaseEntry {
  readonly length: number;
  readonly uses: number;
  readonly nameIdOffset: number;
  readonly name: string | undefined;
}

interface CompactUnitsBase {
  readonly units: ReadonlyMap<string, CompactUnitsBaseEntry>;
  readonly numbers: ReadonlyMap<string, CompactUnitsBaseEntry>;
  readonly namedCount: number;
}

interface CompactPrefixSnapshot {
  readonly prefixDefCount: number;
  readonly prefixSize: number;
  readonly prefixOpSize: number;
  readonly prefixTextCount: number;
  readonly origStoreSize: number;
  readonly origOpSize: number;
  readonly origTextCount: number;
  readonly prefixKinds: Uint8Array;
  readonly prefixPlacements: Uint16Array;
  readonly prefixNames: Int32Array;
  readonly prefixFirsts: Int32Array;
  readonly prefixCounts: Int32Array;
  readonly prefixOperands: Int32Array;
  readonly extraKinds: Uint8Array;
  readonly extraPlacements: Uint16Array;
  readonly extraNames: Int32Array;
  readonly extraFirsts: Int32Array;
  readonly extraCounts: Int32Array;
  readonly extraOperands: Int32Array;
  readonly extraTexts: readonly string[];
  readonly prefixDeltaNameNodes: Int32Array;
  readonly prefixDeltaOpIndices: Int32Array;
  readonly extraDeltaNameNodes: Int32Array;
  readonly extraDeltaOpIndices: Int32Array;
  readonly readBufDeltaIndices: Int32Array;
  readonly hasNonTlcNumber: boolean;
  readonly shapesItems: Int32Array;
  readonly shapesLength: number;
  readonly shapeTable: Int32Array;
  readonly shapeTableSize: number;
  readonly shapeHashes: Int32Array;
  readonly shapeStarts: Int32Array;
  readonly shapeEnds: Int32Array;
  readonly shapeNameIds: Int32Array;
  readonly shapeNames: readonly string[];
  readonly shapeCount: number;
  readonly mergedIds: Int32Array;
  readonly hasMerged: boolean;
  readonly textMerged: ReadonlyMap<string, string> | undefined;
  readonly mergedByName: ReadonlyMap<string, string> | undefined;
  readonly firsts: ReadonlyMap<string, string>;
  readonly foldedPrefix: readonly CodeDefinition[];
  readonly prefixTextDefs: readonly (readonly [number, string])[];
  readonly unitsBase: CompactUnitsBase;
  readonly prefixUnitsDefs: readonly {
    readonly name: string;
    readonly codeOffset: number;
    readonly readStart: number;
    readonly readEnd: number;
  }[];
  readonly keptPrefix: readonly NamedDefinition[];
  readonly readBuf: Int32Array;
  readonly prefixTextFlags: Uint8Array;
  readonly extraTextFlags: Uint8Array;
  readonly collectedList: readonly string[];
  readonly seenGlobalStrings: ReadonlySet<string>;
  readonly lengthUpperBound: number;
  readonly runtimeViewCache: WeakMap<ReadonlySet<string>, readonly string[]>;
  keptPrefixSeenBits?: Uint32Array;
  keptPrefixSeenFallback?: readonly string[];
  keptPrefixDupName?: string | null;
  readonly keptPrefixRuntimeConflictCache: WeakMap<ReadonlySet<string>, string | null>;
}

interface CompactedIntlUnitEntry {
  readonly kind: "units" | "numbers";
  readonly key: string;
  readonly length: number;
  readonly name: string;
}

interface CompactedIntlBlock {
  readonly rawTexts: readonly string[];
  readonly items: readonly NamedDefinition[];
  readonly newUnits: readonly CompactedIntlUnitEntry[];
  readonly collectedTexts: readonly string[];
  readonly nonUnitBaseNames: readonly string[];
  readonly totalLengthUpperBound: number;
}

interface CompactedIntlDefEntry {
  readonly item: NamedDefinition;
  readonly collectedTexts: readonly string[];
  readonly nonUnitBaseNames: readonly string[];
  readonly len: number;
}

const compactIntlBlockCache = new WeakMap<CompactPrefixSnapshot, Map<string, CompactedIntlBlock>>();
const compactIntlDefCache = new WeakMap<
  CompactPrefixSnapshot,
  Map<string, CompactedIntlDefEntry>
>();

interface CachedStepsAnalysis {
  readonly defNames: readonly string[];
  readonly stepDefinitions: ReadonlyMap<string, number>;
  readonly bindings: ReturnType<typeof getBindings>;
}

const stepsAnalysisCache = new Map<string, CachedStepsAnalysis>();

const getCachedStepsAnalysis = (steps: string): CachedStepsAnalysis => {
  const hit = stepsAnalysisCache.get(steps);
  if (hit !== undefined) return hit;
  const defNames: string[] = [];
  const stepDefinitions = new Map<string, number>();
  const matches: (readonly [string, number])[] = [];
  for (const match of steps.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)(?:\([^)\n]*\))? ==/gm)) {
    defNames.push(match[1]);
    matches.push([match[1], match.index]);
  }
  for (let i = matches.length - 1; i >= 0; i--) {
    stepDefinitions.set(matches[i][0], matches[i][1]);
  }
  const entry: CachedStepsAnalysis = {
    defNames,
    stepDefinitions,
    bindings: getBindings(steps),
  };
  if (stepsAnalysisCache.size >= 16) {
    const oldest = stepsAnalysisCache.keys().next().value;
    if (oldest !== undefined) stepsAnalysisCache.delete(oldest);
  }
  stepsAnalysisCache.set(steps, entry);
  return entry;
};

const MAX_COMPACT_PREFIX_CACHE = 12;
const compactPrefixCache = new Map<string, CompactPrefixSnapshot>();

const getCompactPrefixSnapshot = (key: string): CompactPrefixSnapshot | undefined => {
  const hit = compactPrefixCache.get(key);
  if (hit !== undefined) {
    compactPrefixCache.delete(key);
    compactPrefixCache.set(key, hit);
  }
  return hit;
};

const saveCompactPrefixSnapshot = (key: string, snapshot: CompactPrefixSnapshot) => {
  if (compactPrefixCache.size >= MAX_COMPACT_PREFIX_CACHE) {
    const oldest = compactPrefixCache.keys().next().value;
    if (oldest !== undefined) compactPrefixCache.delete(oldest);
  }
  compactPrefixCache.set(key, snapshot);
};

interface CompactCodeOptions {
  isRowsMoved: boolean;
}

export const compactCode = (
  definitions: readonly CodeDefinition[],
  options: CompactCodeOptions,
  collectedNames?: CollectedNames,
  prefixHint?: CompactPrefixHint,
): NamedDefinition[] => {
  const store = getCodeStore();
  if (options.isRowsMoved) {
    store.materializeDeferredPrefix();
    store.moveRows();
  }
  const walker = createStoredWalker(store);
  const origStoreSize = store.size;
  const origOpSize = store.operandSize;
  const initialTextCount = store.texts.length;
  const canUsePrefix =
    !options.isRowsMoved &&
    collectedNames !== undefined &&
    prefixHint !== undefined &&
    prefixHint.defCount > 100 &&
    definitions.length > prefixHint.defCount &&
    prefixHint.storeSize <= origStoreSize &&
    prefixHint.operandSize <= origOpSize &&
    prefixHint.textCount <= initialTextCount;
  const hookTextIds = new Int32Array(initialTextCount);
  hookTextIds.fill(-1);
  for (const hook of HOOKS.keys()) {
    const id = store.textIds.get(hook);
    if (id !== undefined) hookTextIds[id] = store.getTextId(`Program${hook}`);
    const progId = store.textIds.get(`Program${hook}`);
    if (progId !== undefined && progId < initialTextCount && hookTextIds[progId] === -1) {
      hookTextIds[progId] = -2;
    }
  }
  const nTextId = store.textIds.get("N") ?? -1;
  const svTextId = store.textIds.get("SV") ?? -1;
  let textMerged: Map<string, string> | undefined;
  let mergedByName: Map<string, string> | undefined;
  let hasMerged = false;
  let mergedIds = new Int32Array(Math.max(256, store.texts.length));
  mergedIds.fill(-1);
  const recordMergedId = (fromId: number, toId: number) => {
    hasMerged = true;
    if (fromId >= mergedIds.length) {
      let nextLength = mergedIds.length;
      while (nextLength <= fromId) nextLength *= 2;
      const grown = new Int32Array(nextLength);
      grown.fill(-1);
      grown.set(mergedIds);
      mergedIds = grown;
    }
    mergedIds[fromId] = toId;
    const fromName = store.texts[fromId];
    if (fromName !== undefined) {
      mergedByName ??= new Map();
      mergedByName.set(fromName, store.texts[toId]);
    }
  };
  const recordMergedText = (fromName: string, toName: string) => {
    hasMerged = true;
    textMerged ??= new Map();
    textMerged.set(fromName, toName);
    const resolvedFrom = store.textIds.get(fromName);
    if (resolvedFrom !== undefined) {
      recordMergedId(resolvedFrom, store.getTextId(toName));
    }
  };
  const lookupMergedName = (name: string): string | undefined => {
    if (textMerged !== undefined) {
      const direct = textMerged.get(name);
      if (direct !== undefined) return direct;
    }
    if (mergedByName !== undefined) {
      const byName = mergedByName.get(name);
      if (byName !== undefined) return byName;
    }
    const id = store.textIds.get(name);
    if (id !== undefined && id < mergedIds.length) {
      const mapped = mergedIds[id];
      if (mapped >= 0) return store.texts[mapped];
    }
    return undefined;
  };
  let baseSnap: CompactPrefixSnapshot | undefined;
  let prefixTextDefs: (readonly [number, string])[] | undefined;
  if (canUsePrefix && prefixHint !== undefined) {
    const prefixDefCount = prefixHint.defCount;
    prefixTextDefs = [];
    for (let i = 0; i < prefixDefCount; i++) {
      if (definitions[i].code === undefined) {
        prefixTextDefs.push([i, definitions[i].text ?? ""]);
      }
    }
    const candidate = getCompactPrefixSnapshot(prefixHint.key);
    let isSnapValid =
      candidate !== undefined &&
      candidate.prefixDefCount === prefixDefCount &&
      candidate.prefixSize === prefixHint.storeSize &&
      candidate.prefixOpSize === prefixHint.operandSize &&
      candidate.prefixTextCount === prefixHint.textCount &&
      candidate.prefixTextDefs.length === prefixTextDefs.length;
    if (isSnapValid && candidate !== undefined) {
      for (let i = 0; i < prefixTextDefs.length; i++) {
        if (
          candidate.prefixTextDefs[i][0] !== prefixTextDefs[i][0] ||
          candidate.prefixTextDefs[i][1] !== prefixTextDefs[i][1]
        ) {
          isSnapValid = false;
          break;
        }
      }
    }
    if (isSnapValid) baseSnap = candidate;
  }
  const firsts = new Map<string, string>();
  const shapes = new StoredShapes(
    baseSnap !== undefined ? 4096 : Math.max(1 << 16, store.size * 2),
  );
  const defCapacity = Math.max(
    16,
    baseSnap !== undefined ? definitions.length - baseSnap.prefixDefCount : definitions.length,
  );
  let shapeTableSize = 32;
  while (shapeTableSize < defCapacity * 2) shapeTableSize *= 2;
  let shapeTableMask = shapeTableSize - 1;
  let shapeTable = new Int32Array(shapeTableSize);
  let shapeHashes = new Int32Array(defCapacity);
  let shapeStarts = new Int32Array(defCapacity);
  let shapeEnds = new Int32Array(defCapacity);
  let shapeNameIds = new Int32Array(defCapacity);
  const shapeNames: string[] = [];
  shapeNames.length = defCapacity;
  let shapeCount = 0;
  const growShapeTable = () => {
    shapeTableSize *= 2;
    shapeTableMask = shapeTableSize - 1;
    shapeTable = new Int32Array(shapeTableSize);
    for (let index = 0; index < shapeCount; index++) {
      let slot = shapeHashes[index] & shapeTableMask;
      while (shapeTable[slot] !== 0) slot = (slot + 1) & shapeTableMask;
      shapeTable[slot] = index + 1;
    }
  };
  const ensureShapeCapacity = (needed: number) => {
    if (needed <= shapeHashes.length) return;
    let nextCap = shapeHashes.length;
    while (nextCap < needed) nextCap *= 2;
    const growArr = (arr: Int32Array) => {
      const next = new Int32Array(nextCap);
      next.set(arr);
      return next;
    };
    shapeHashes = growArr(shapeHashes);
    shapeStarts = growArr(shapeStarts);
    shapeEnds = growArr(shapeEnds);
    shapeNameIds = growArr(shapeNameIds);
    shapeNames.length = nextCap;
  };
  const rename = (text: string) =>
    hasMerged
      ? text.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, (name) => lookupMergedName(name) ?? name)
      : text;
  const foldStoredNodeFast = (node: CodeNode): CodeNode => {
    const kind = store.kinds[node];
    if (kind === CODE_KINDS.Identifier) {
      const nameId = store.names[node];
      if (nameId < hookTextIds.length) {
        const mapped = hookTextIds[nameId];
        if (mapped >= 0) store.names[node] = mapped;
      }
      return node;
    }
    if (kind !== CODE_KINDS.Apply) return node;
    const nameId = store.names[node];
    if (store.counts[node] === 1 && (nameId === nTextId || nameId === svTextId)) {
      const literal = store.operands[store.firsts[node]];
      if (store.kinds[literal] === CODE_KINDS.String) {
        const units = codeUnitsId(store.names[literal]);
        return nameId === nTextId ? units : applyStatic1(TEXT_STR, units);
      }
    }
    if (nameId < hookTextIds.length) {
      const mapped = hookTextIds[nameId];
      if (mapped >= 0) store.names[node] = mapped;
    }
    return node;
  };
  const sequenceNodes: CodeNode[] = [];
  const sequenceEnds: number[] = [];
  const record = (node: CodeNode) => {
    const kind = store.kinds[node];
    if (kind === CODE_KINDS.Units || (kind === CODE_KINDS.Tuple && isStoredNumbers(store, node)))
      sequenceNodes.push(node);
    return node;
  };
  const foldHook = (node: CodeNode) => record(foldStoredNodeFast(node));
  const foldDefinition = (definition: CodeDefinition): CodeDefinition => {
    const code = definition.code;
    if (code === undefined) {
      if (INTL_TEXT_DEF_NAME_RE.test(definition.name)) {
        return definition;
      }
      const isHook = HOOKS.has(definition.name);
      const name = isHook ? `Program${definition.name}` : definition.name;
      const isHookName = isHook || (name.startsWith("Program") && HOOKS.has(name.slice(7)));
      const text = foldNames(
        (definition.text ?? "").replace(HOOK_NAMES, (hook) => `Program${hook}`),
      );
      if (!isHookName) {
        // oxlint-disable-next-line tla-ts/no-joined-keys -- the arity is a number, so it ends at the space
        const key = `${definition.arity} ${rename(text).slice(name.length)}`;
        const first = baseSnap?.firsts.get(key) ?? firsts.get(key);
        if (first === undefined) firsts.set(key, name);
        else recordMergedText(name, first);
      }
      return { name, arity: definition.arity, text };
    }
    const defNameId = store.names[code];
    const hookMapped = defNameId < initialTextCount ? hookTextIds[defNameId] : -1;
    const isHook = hookMapped >= 0;
    const isHookName = hookMapped !== -1;
    const name = isHook ? `Program${definition.name}` : definition.name;
    if (isHook) store.names[code] = hookMapped;
    if (isHookName) {
      if (!INLINE_UNITS_HOST_DEFS.has(name)) walker.walkReplace(code, foldHook);
      return { name, arity: definition.arity, code };
    }
    const start = shapes.length;
    shapes.beginShape();
    shapes.addHead(store, code);
    walker.walkFoldAndShape(
      code,
      hookTextIds,
      nTextId,
      svTextId,
      hasMerged ? mergedIds : undefined,
      shapes,
      sequenceNodes,
    );
    const hash = shapes.hash;
    const end = shapes.length;
    let slot = hash & shapeTableMask;
    let foundName: string | undefined;
    let foundNameId = -1;
    if (baseSnap !== undefined) {
      const bTable = baseSnap.shapeTable;
      const bMask = baseSnap.shapeTableSize - 1;
      const bHashes = baseSnap.shapeHashes;
      const bStarts = baseSnap.shapeStarts;
      const bEnds = baseSnap.shapeEnds;
      const bItems = baseSnap.shapesItems;
      const bLen = end - start;
      const sItems = shapes.items;
      let bSlot = hash & bMask;
      for (;;) {
        const entry = bTable[bSlot];
        if (entry === 0) break;
        const index = entry - 1;
        if (bHashes[index] === hash && bEnds[index] - bStarts[index] === bLen) {
          const bOff = bStarts[index];
          let same = true;
          for (let k = 0; k < bLen; k++) {
            if (bItems[bOff + k] !== sItems[start + k]) {
              same = false;
              break;
            }
          }
          if (same) {
            foundName = baseSnap.shapeNames[index];
            foundNameId = baseSnap.shapeNameIds[index];
            break;
          }
        }
        bSlot = (bSlot + 1) & bMask;
      }
    }
    if (foundName === undefined) {
      for (;;) {
        const entry = shapeTable[slot];
        if (entry === 0) break;
        const index = entry - 1;
        if (
          shapeHashes[index] === hash &&
          shapes.isSame(shapeStarts[index], shapeEnds[index], start, end)
        ) {
          foundName = shapeNames[index];
          foundNameId = shapeNameIds[index];
          break;
        }
        slot = (slot + 1) & shapeTableMask;
      }
    }
    if (foundName !== undefined) {
      recordMergedId(store.names[code], foundNameId);
      shapes.length = start;
    } else {
      if (shapeCount * 2 >= shapeTableSize) {
        growShapeTable();
        slot = hash & shapeTableMask;
        while (shapeTable[slot] !== 0) slot = (slot + 1) & shapeTableMask;
      }
      ensureShapeCapacity(shapeCount + 1);
      const index = shapeCount++;
      shapeHashes[index] = hash;
      shapeStarts[index] = start;
      shapeEnds[index] = end;
      shapeNameIds[index] = store.names[code];
      shapeNames[index] = name;
      shapeTable[slot] = index + 1;
    }
    return { name, arity: definition.arity, code };
  };
  const folded: CodeDefinition[] = [];
  folded.length = definitions.length;
  sequenceEnds.length = definitions.length;
  const isDefinitionMerged = (definition: CodeDefinition) => {
    const code = definition.code;
    if (code !== undefined) {
      const id = store.names[code];
      return id < mergedIds.length && mergedIds[id] >= 0;
    }
    return textMerged !== undefined && textMerged.has(definition.name);
  };
  const unitsNames = createUnitsNames();
  const nameSequence = (node: CodeNode, sequence: UnitsSequence) => {
    if (store.kinds[node] === CODE_KINDS.Identifier) return;
    if (sequence.nameId === -1) {
      sequence.nameId = store.addUniqueTextId(unitsNames.getName(sequence));
    }
    store.kinds[node] = CODE_KINDS.Identifier;
    store.placements[node] = INLINE_PLACEMENT;
    store.names[node] = sequence.nameId;
    store.counts[node] = 0;
  };
  if (canUsePrefix && prefixHint !== undefined) {
    const prefixDefCount = prefixHint.defCount;
    const cachedSnap = baseSnap;
    const isSnapValid = cachedSnap !== undefined;
    const emptyNames: string[] = [];
    const emptyReads: string[] = [];
    const collectedList = collectedNames.list;
    const seenGlobalStrings = new Set<string>();
    const kept: NamedDefinition[] = [];
    const textFlags = new Uint8Array(
      Math.max(256, (store.texts.length + (cachedSnap?.extraTexts.length ?? 0)) * 2),
    );
    const seenReadEpoch = new Int32Array(textFlags.length);
    const ensureTextTables = (id: number) => {
      if (id < fastCollectCtx.textFlags.length) return;
      let nextLength = fastCollectCtx.textFlags.length;
      while (nextLength <= id) nextLength *= 2;
      const nextFlags = new Uint8Array(nextLength);
      nextFlags.set(fastCollectCtx.textFlags);
      fastCollectCtx.textFlags = nextFlags;
      const nextEpoch = new Int32Array(nextLength);
      nextEpoch.set(fastCollectCtx.seenReadEpoch);
      fastCollectCtx.seenReadEpoch = nextEpoch;
    };
    const addCollectedText = (word: string) => {
      const id = store.textIds.get(word);
      if (id !== undefined) {
        if (id >= fastCollectCtx.textFlags.length) ensureTextTables(id);
        if ((fastCollectCtx.textFlags[id] & 2) === 0) {
          fastCollectCtx.textFlags[id] |= 2;
          collectedList.push(word);
        }
        return;
      }
      if (!seenGlobalStrings.has(word)) {
        seenGlobalStrings.add(word);
        collectedList.push(word);
      }
    };
    collectedNames.add = addCollectedText;
    const onFastWord = (word: string, isInString: boolean) => {
      const wordId = store.textIds.get(word);
      if (wordId !== undefined) {
        if (wordId >= fastCollectCtx.textFlags.length) ensureTextTables(wordId);
        const flags = fastCollectCtx.textFlags[wordId];
        if ((flags & 2) === 0) {
          fastCollectCtx.textFlags[wordId] = flags | 2;
          collectedList.push(word);
        }
        if (
          !isInString &&
          (flags & 1) !== 0 &&
          fastCollectCtx.seenReadEpoch[wordId] !== fastCollectCtx.epoch
        ) {
          fastCollectCtx.seenReadEpoch[wordId] = fastCollectCtx.epoch;
          let readBuf = fastCollectCtx.readBuf;
          const readCount = fastCollectCtx.readCount;
          if (readCount === readBuf.length) readBuf = fastCollectCtx.growReadBuf();
          readBuf[readCount] = wordId;
          fastCollectCtx.readCount = readCount + 1;
        }
        return;
      }
      if (!seenGlobalStrings.has(word)) {
        seenGlobalStrings.add(word);
        collectedList.push(word);
      }
    };
    let packedReadBuf = new Int32Array(Math.max(1024, folded.length * 4));
    const growReadBuf = () => {
      const next = new Int32Array(packedReadBuf.length * 2);
      next.set(packedReadBuf);
      packedReadBuf = next;
      fastCollectCtx.readBuf = next;
      return next;
    };
    const fastCollectCtx = {
      textFlags,
      seenReadEpoch,
      ensureTextTables,
      epoch: 0,
      currentNames: undefined as string[] | undefined,
      readBuf: packedReadBuf,
      readCount: 0,
      growReadBuf,
      collectedList,
      seenGlobalStrings,
      onTextWord: onFastWord,
      renameIds: undefined as Int32Array | undefined,
      lengthUpperBound: -1,
    };
    const prefixUnitsDefinitions: NamedDefinition[] = [];
    let tailSeqStart = 0;
    let activeSnap: CompactPrefixSnapshot | undefined = cachedSnap;
    if (isSnapValid && cachedSnap !== undefined) {
      store.clearDeferredPrefix();
      const nodeDelta = origStoreSize - cachedSnap.origStoreSize;
      const opDelta = origOpSize - cachedSnap.origOpSize;
      const textDelta = initialTextCount - cachedSnap.origTextCount;
      const extraNodeCount = cachedSnap.extraKinds.length;
      const extraOpCount = cachedSnap.extraOperands.length;
      store.ensureCapacity(origStoreSize + extraNodeCount, origOpSize + extraOpCount);
      store.kinds.set(cachedSnap.prefixKinds, 0);
      store.placements.set(cachedSnap.prefixPlacements, 0);
      store.names.set(cachedSnap.prefixNames, 0);
      store.firsts.set(cachedSnap.prefixFirsts, 0);
      store.counts.set(cachedSnap.prefixCounts, 0);
      store.operands.set(cachedSnap.prefixOperands, 0);
      if (textDelta !== 0) {
        const sNames = store.names;
        const pDeltaNodes = cachedSnap.prefixDeltaNameNodes;
        for (let i = 0; i < pDeltaNodes.length; i++) {
          sNames[pDeltaNodes[i]] += textDelta;
        }
      }
      if (nodeDelta !== 0) {
        const sOps = store.operands;
        const pDeltaOps = cachedSnap.prefixDeltaOpIndices;
        for (let i = 0; i < pDeltaOps.length; i++) {
          sOps[pDeltaOps[i]] += nodeDelta;
        }
      }
      if (extraNodeCount > 0) {
        store.kinds.set(cachedSnap.extraKinds, origStoreSize);
        store.placements.set(cachedSnap.extraPlacements, origStoreSize);
        store.names.set(cachedSnap.extraNames, origStoreSize);
        store.counts.set(cachedSnap.extraCounts, origStoreSize);
        const sFirsts = store.firsts;
        const eFirsts = cachedSnap.extraFirsts;
        for (let i = 0; i < extraNodeCount; i++) {
          sFirsts[origStoreSize + i] = eFirsts[i] + opDelta;
        }
        if (textDelta !== 0) {
          const sNames = store.names;
          const eDeltaNodes = cachedSnap.extraDeltaNameNodes;
          for (let i = 0; i < eDeltaNodes.length; i++) {
            sNames[origStoreSize + eDeltaNodes[i]] += textDelta;
          }
        }
        store.size = origStoreSize + extraNodeCount;
      }
      if (extraOpCount > 0) {
        store.operands.set(cachedSnap.extraOperands, origOpSize);
        if (nodeDelta !== 0) {
          const sOps = store.operands;
          const eDeltaOps = cachedSnap.extraDeltaOpIndices;
          for (let i = 0; i < eDeltaOps.length; i++) {
            sOps[origOpSize + eDeltaOps[i]] += nodeDelta;
          }
        }
        store.operandSize = origOpSize + extraOpCount;
      }
      const extraTexts = cachedSnap.extraTexts;
      const extraTextLen = extraTexts.length;
      const sTexts = store.texts;
      const sTextIds = store.textIds;
      const baseTextLen = sTexts.length;
      sTexts.length = baseTextLen + extraTextLen;
      for (let i = 0; i < extraTextLen; i++) {
        const t = extraTexts[i];
        const nextId = baseTextLen + i;
        sTexts[nextId] = t;
        sTextIds.set(t, nextId);
      }
      if (cachedSnap.hasNonTlcNumber) store.hasNonTlcNumber = true;
      if (mergedIds.length < cachedSnap.mergedIds.length) {
        mergedIds = cachedSnap.mergedIds.slice();
      } else {
        mergedIds.set(cachedSnap.mergedIds, 0);
      }
      hasMerged = cachedSnap.hasMerged;
      textMerged = cachedSnap.textMerged === undefined ? undefined : new Map(cachedSnap.textMerged);
      mergedByName =
        cachedSnap.mergedByName === undefined ? undefined : new Map(cachedSnap.mergedByName);
      for (let i = 0; i < prefixDefCount; i++) folded[i] = cachedSnap.foldedPrefix[i];
      unitsNames.attachBase(cachedSnap.unitsBase, initialTextCount);
      ensureTextTables(store.texts.length + 256);
      fastCollectCtx.textFlags.set(cachedSnap.prefixTextFlags, 0);
      fastCollectCtx.textFlags.set(cachedSnap.extraTextFlags, initialTextCount);
      const snapCollected = cachedSnap.collectedList;
      const snapCollectedLen = snapCollected.length;
      const prevCollectedLen = collectedList.length;
      collectedList.length = prevCollectedLen + snapCollectedLen;
      for (let i = 0; i < snapCollectedLen; i++) {
        collectedList[prevCollectedLen + i] = snapCollected[i];
      }
      if (prevCollectedLen === 0) {
        collectedNames.prefixSnap = cachedSnap;
        collectedNames.prefixCollectedCount = snapCollectedLen;
      }
      for (const s of cachedSnap.seenGlobalStrings) seenGlobalStrings.add(s);
      while (fastCollectCtx.readBuf.length < cachedSnap.readBuf.length + 1024) {
        growReadBuf();
      }
      const rBuf = fastCollectCtx.readBuf;
      const snapRBuf = cachedSnap.readBuf;
      rBuf.set(snapRBuf, 0);
      if (textDelta !== 0) {
        const rDeltaIdx = cachedSnap.readBufDeltaIndices;
        for (let i = 0; i < rDeltaIdx.length; i++) {
          rBuf[rDeltaIdx[i]] += textDelta;
        }
      }
      fastCollectCtx.readCount = snapRBuf.length;
      fastCollectCtx.lengthUpperBound = cachedSnap.lengthUpperBound;
      const snapUnits = cachedSnap.prefixUnitsDefs;
      prefixUnitsDefinitions.length = snapUnits.length;
      for (let i = 0; i < snapUnits.length; i++) {
        const u = snapUnits[i];
        prefixUnitsDefinitions[i] = {
          definition: { name: u.name, arity: 0, code: origStoreSize + u.codeOffset },
          names: emptyNames,
          reads: emptyReads,
          readStart: u.readStart,
          readEnd: u.readEnd,
        };
      }
      const kp = cachedSnap.keptPrefix;
      kept.length = kp.length;
      for (let i = 0; i < kp.length; i++) kept[i] = kp[i];
    } else {
      store.materializeDeferredPrefix();
      for (let index = 0; index < prefixDefCount; index++) {
        folded[index] = foldDefinition(definitions[index]);
        sequenceEnds[index] = sequenceNodes.length;
      }
      tailSeqStart = sequenceNodes.length;
      const prefixSequences: UnitsSequence[] = [];
      prefixSequences.length = tailSeqStart;
      for (let index = 0; index < prefixDefCount; index++) {
        if (isDefinitionMerged(folded[index])) continue;
        for (
          let position = index === 0 ? 0 : sequenceEnds[index - 1];
          position < sequenceEnds[index];
          position++
        ) {
          const node = sequenceNodes[position];
          const sequence = unitsNames.getSequence(
            store.kinds[node] === CODE_KINDS.Units
              ? store.getName(node)
              : Array.from({ length: store.counts[node] }, (_value, offset) =>
                  store.getName(store.getOperand(node, offset)),
                ),
          );
          prefixSequences[position] = sequence;
          sequence.uses++;
        }
      }
      for (let index = 0; index < prefixDefCount; index++) {
        const definition = folded[index];
        if (!isDefinitionMerged(definition)) {
          const id =
            definition.code !== undefined
              ? store.names[definition.code]
              : store.getTextId(definition.name);
          ensureTextTables(id);
          fastCollectCtx.textFlags[id] = 1;
        }
      }
      for (const hook of HOOKS.keys()) {
        const progId = store.textIds.get(`Program${hook}`);
        if (progId !== undefined) {
          ensureTextTables(progId);
          fastCollectCtx.textFlags[progId] = 1;
        }
      }
      const prefixRenameIds = hasMerged ? mergedIds : undefined;
      for (let index = 0; index < prefixDefCount; index++) {
        const definition = folded[index];
        if (isDefinitionMerged(definition)) continue;
        if (definition.code === undefined) {
          const renamedText = unitsNames.renameText(rename(definition.text ?? ""));
          fastCollectCtx.lengthUpperBound += 1 + renamedText.length;
          const textWords = getTextWords({ ...definition, text: renamedText });
          for (let wordIndex = 0; wordIndex < textWords.names.length; wordIndex++) {
            addCollectedText(textWords.names[wordIndex]);
          }
          kept.push(textWords);
          continue;
        }
        const seqStart = index === 0 ? 0 : sequenceEnds[index - 1];
        const seqEnd = sequenceEnds[index];
        for (let position = seqStart; position < seqEnd; position++) {
          const sequence = prefixSequences[position];
          const seqNode = sequenceNodes[position];
          if (!isInlined(sequence)) {
            nameSequence(seqNode, sequence);
            const unitId = store.names[seqNode];
            ensureTextTables(unitId);
            fastCollectCtx.textFlags[unitId] |= 1;
          }
        }
        const readStart = fastCollectCtx.readCount;
        const words: NamedDefinition = {
          definition,
          names: emptyNames,
          reads: emptyReads,
          readStart,
          readEnd: readStart,
        };
        fastCollectCtx.epoch++;
        fastCollectCtx.renameIds = prefixRenameIds;
        walker.walkCollectFast(definition.code, fastCollectCtx);
        words.readEnd = fastCollectCtx.readCount;
        kept.push(words);
      }
      const builtPrefixUnits = unitsNames.getDefinitions((name, code) => {
        const readStart = fastCollectCtx.readCount;
        const definition: CodeDefinition = { name, arity: 0, code };
        const words: NamedDefinition = {
          definition,
          names: emptyNames,
          reads: emptyReads,
          readStart,
          readEnd: readStart,
        };
        fastCollectCtx.epoch++;
        fastCollectCtx.renameIds = undefined;
        walker.walkCollectFast(code, fastCollectCtx);
        words.readEnd = fastCollectCtx.readCount;
        return words;
      });
      for (let i = 0; i < builtPrefixUnits.length; i++) {
        prefixUnitsDefinitions.push(builtPrefixUnits[i]);
      }
      const extraTextCount = store.texts.length - initialTextCount;
      const snapPrefixTextFlags = fastCollectCtx.textFlags.slice(0, prefixHint.textCount);
      const snapExtraTextFlags = fastCollectCtx.textFlags.slice(
        initialTextCount,
        initialTextCount + extraTextCount,
      );
      const pDeltaNameList: number[] = [];
      {
        const sKinds = store.kinds;
        const sNames = store.names;
        for (let n = 0; n < prefixHint.storeSize; n++) {
          if (sKinds[n] !== CODE_KINDS.Case && sNames[n] >= initialTextCount) {
            pDeltaNameList.push(n);
          }
        }
      }
      const pDeltaOpList: number[] = [];
      {
        const sOps = store.operands;
        for (let o = 0; o < prefixHint.operandSize; o++) {
          if (sOps[o] >= origStoreSize) pDeltaOpList.push(o);
        }
      }
      const extraKindsSlice = store.kinds.slice(origStoreSize, store.size);
      const extraNamesSlice = store.names.slice(origStoreSize, store.size);
      const extraOperandsSlice = store.operands.slice(origOpSize, store.operandSize);
      const eDeltaNameList: number[] = [];
      for (let i = 0; i < extraKindsSlice.length; i++) {
        if (extraKindsSlice[i] !== CODE_KINDS.Case && extraNamesSlice[i] >= initialTextCount) {
          eDeltaNameList.push(i);
        }
      }
      const eDeltaOpList: number[] = [];
      for (let i = 0; i < extraOperandsSlice.length; i++) {
        if (extraOperandsSlice[i] >= origStoreSize) eDeltaOpList.push(i);
      }
      const snapReadBuf = fastCollectCtx.readBuf.slice(0, fastCollectCtx.readCount);
      const rDeltaList: number[] = [];
      for (let i = 0; i < snapReadBuf.length; i++) {
        if (snapReadBuf[i] >= initialTextCount) rDeltaList.push(i);
      }
      const savedSnap: CompactPrefixSnapshot = {
        prefixDefCount,
        prefixSize: prefixHint.storeSize,
        prefixOpSize: prefixHint.operandSize,
        prefixTextCount: prefixHint.textCount,
        origStoreSize,
        origOpSize,
        origTextCount: initialTextCount,
        prefixKinds: store.kinds.slice(0, prefixHint.storeSize),
        prefixPlacements: store.placements.slice(0, prefixHint.storeSize),
        prefixNames: store.names.slice(0, prefixHint.storeSize),
        prefixFirsts: store.firsts.slice(0, prefixHint.storeSize),
        prefixCounts: store.counts.slice(0, prefixHint.storeSize),
        prefixOperands: store.operands.slice(0, prefixHint.operandSize),
        extraKinds: extraKindsSlice,
        extraPlacements: store.placements.slice(origStoreSize, store.size),
        extraNames: extraNamesSlice,
        extraFirsts: store.firsts.slice(origStoreSize, store.size),
        extraCounts: store.counts.slice(origStoreSize, store.size),
        extraOperands: extraOperandsSlice,
        extraTexts: store.texts.slice(initialTextCount),
        prefixDeltaNameNodes: Int32Array.from(pDeltaNameList),
        prefixDeltaOpIndices: Int32Array.from(pDeltaOpList),
        extraDeltaNameNodes: Int32Array.from(eDeltaNameList),
        extraDeltaOpIndices: Int32Array.from(eDeltaOpList),
        readBufDeltaIndices: Int32Array.from(rDeltaList),
        hasNonTlcNumber: store.hasNonTlcNumber,
        shapesItems: shapes.items.slice(0, shapes.length),
        shapesLength: shapes.length,
        shapeTable: shapeTable.slice(),
        shapeTableSize,
        shapeHashes: shapeHashes.slice(0, shapeCount),
        shapeStarts: shapeStarts.slice(0, shapeCount),
        shapeEnds: shapeEnds.slice(0, shapeCount),
        shapeNameIds: shapeNameIds.slice(0, shapeCount),
        shapeNames: shapeNames.slice(0, shapeCount),
        shapeCount,
        mergedIds: mergedIds.slice(),
        hasMerged,
        textMerged: textMerged === undefined ? undefined : new Map(textMerged),
        mergedByName: mergedByName === undefined ? undefined : new Map(mergedByName),
        firsts: new Map(firsts),
        foldedPrefix: folded.slice(0, prefixDefCount),
        prefixTextDefs: prefixTextDefs ?? [],
        unitsBase: unitsNames.snapshotBase(initialTextCount),
        prefixUnitsDefs: builtPrefixUnits.map((item) => ({
          name: item.definition.name,
          codeOffset: item.definition.code! - origStoreSize,
          readStart: item.readStart ?? 0,
          readEnd: item.readEnd ?? 0,
        })),
        keptPrefix: kept.slice(),
        readBuf: snapReadBuf,
        prefixTextFlags: snapPrefixTextFlags,
        extraTextFlags: snapExtraTextFlags,
        collectedList: collectedList.slice(),
        seenGlobalStrings: new Set(seenGlobalStrings),
        lengthUpperBound: fastCollectCtx.lengthUpperBound,
        runtimeViewCache: new WeakMap(),
        keptPrefixRuntimeConflictCache: new WeakMap(),
      };
      saveCompactPrefixSnapshot(prefixHint.key, savedSnap);
      activeSnap = savedSnap;
      collectedNames.prefixSnap = savedSnap;
      collectedNames.prefixCollectedCount = savedSnap.collectedList.length;
    }
    const keptPrefixCount = kept.length;
    // Tail fold: prefixDefCount .. definitions.length - 1
    for (let index = prefixDefCount; index < definitions.length; index++) {
      folded[index] = foldDefinition(definitions[index]);
      sequenceEnds[index] = sequenceNodes.length;
    }
    const tailSequences: UnitsSequence[] = [];
    tailSequences.length = sequenceNodes.length - tailSeqStart;
    for (let index = prefixDefCount; index < folded.length; index++) {
      if (isDefinitionMerged(folded[index])) continue;
      const seqStart = index === prefixDefCount ? tailSeqStart : sequenceEnds[index - 1];
      const seqEnd = sequenceEnds[index];
      for (let position = seqStart; position < seqEnd; position++) {
        const node = sequenceNodes[position];
        const sequence = unitsNames.getSequence(
          store.kinds[node] === CODE_KINDS.Units
            ? store.getName(node)
            : Array.from({ length: store.counts[node] }, (_value, offset) =>
                store.getName(store.getOperand(node, offset)),
              ),
        );
        tailSequences[position - tailSeqStart] = sequence;
        sequence.uses++;
      }
    }
    for (let index = prefixDefCount; index < folded.length; index++) {
      const definition = folded[index];
      if (!isDefinitionMerged(definition)) {
        const id =
          definition.code !== undefined
            ? store.names[definition.code]
            : store.getTextId(definition.name);
        ensureTextTables(id);
        fastCollectCtx.textFlags[id] |= 1;
      }
    }
    const renameIds = hasMerged ? mergedIds : undefined;
    // Pre-compact IntlTable*/IntlShared*/IntlLearned* definitions BEFORE non-Intl tail defs assign
    // Units* names so that Intl renamed texts stay byte-for-byte invariant across driver changes.
    let precompactedIntlMap: Map<number, NamedDefinition> | undefined;
    if (activeSnap !== undefined) {
      const intlIndices: number[] = [];
      for (let index = prefixDefCount; index < folded.length; index++) {
        const def = folded[index];
        if (
          !isDefinitionMerged(def) &&
          def.code === undefined &&
          INTL_TEXT_DEF_NAME_RE.test(def.name)
        ) {
          intlIndices.push(index);
        }
      }
      if (intlIndices.length > 0) {
        const firstText = folded[intlIndices[0]].text ?? "";
        const lastText = folded[intlIndices[intlIndices.length - 1]].text ?? "";
        // oxlint-disable-next-line tla-ts/no-joined-keys -- the cache drops its oldest entry, which nested tables would change
        const blockKey = `${intlIndices.length}:${firstText.length}:${lastText.length}:${folded[intlIndices[0]].name}:${folded[intlIndices[intlIndices.length - 1]].name}`;
        let snapBlocks = compactIntlBlockCache.get(activeSnap);
        const cachedBlock = snapBlocks?.get(blockKey);
        let blockHit = false;
        if (cachedBlock !== undefined && cachedBlock.rawTexts.length === intlIndices.length) {
          let textsMatch = true;
          for (let k = 0; k < intlIndices.length; k++) {
            if ((folded[intlIndices[k]].text ?? "") !== cachedBlock.rawTexts[k]) {
              textsMatch = false;
              break;
            }
          }
          if (textsMatch && hasMerged) {
            for (let k = 0; k < cachedBlock.nonUnitBaseNames.length; k++) {
              if (lookupMergedName(cachedBlock.nonUnitBaseNames[k]) !== undefined) {
                textsMatch = false;
                break;
              }
            }
          }
          if (textsMatch) {
            blockHit = true;
            unitsNames.replayTailNamed(cachedBlock.newUnits, store);
            for (let k = 0; k < cachedBlock.collectedTexts.length; k++) {
              addCollectedText(cachedBlock.collectedTexts[k]);
            }
            fastCollectCtx.lengthUpperBound += cachedBlock.totalLengthUpperBound;
            precompactedIntlMap = new Map();
            for (let k = 0; k < intlIndices.length; k++) {
              precompactedIntlMap.set(intlIndices[k], cachedBlock.items[k]);
            }
          }
        }
        if (!blockHit) {
          const tailStart = unitsNames.getTailNamedCount();
          const rawTexts: string[] = [];
          const items: NamedDefinition[] = [];
          const collectedSet = new Set<string>();
          const nonUnitBaseSet = new Set<string>();
          let totalLen = 0;
          let allTemplated = true;
          const builtMap = new Map<number, NamedDefinition>();
          let perDefCache = compactIntlDefCache.get(activeSnap);
          if (perDefCache === undefined) {
            perDefCache = new Map();
            compactIntlDefCache.set(activeSnap, perDefCache);
          }
          for (let k = 0; k < intlIndices.length; k++) {
            const idx = intlIndices[k];
            const definition = folded[idx];
            const rawDefText = definition.text ?? "";
            const cachedDef = perDefCache.get(rawDefText);
            if (cachedDef !== undefined) {
              let ok = true;
              if (hasMerged) {
                for (let i = 0; i < cachedDef.nonUnitBaseNames.length; i++) {
                  if (lookupMergedName(cachedDef.nonUnitBaseNames[i]) !== undefined) {
                    ok = false;
                    break;
                  }
                }
              }
              if (ok) {
                for (let i = 0; i < cachedDef.collectedTexts.length; i++) {
                  const ct = cachedDef.collectedTexts[i];
                  collectedSet.add(ct);
                  addCollectedText(ct);
                }
                for (let i = 0; i < cachedDef.nonUnitBaseNames.length; i++) {
                  nonUnitBaseSet.add(cachedDef.nonUnitBaseNames[i]);
                }
                totalLen += cachedDef.len;
                fastCollectCtx.lengthUpperBound += cachedDef.len;
                rawTexts.push(rawDefText);
                items.push(cachedDef.item);
                builtMap.set(idx, cachedDef.item);
                continue;
              }
            }
            const eqPos = rawDefText.indexOf(" ==");
            if (eqPos === -1) {
              allTemplated = false;
              break;
            }
            const header = rawDefText.slice(0, eqPos + 3);
            const tpl = getIntlBodyTemplate(rawDefText.slice(eqPos + 3));
            let hasAnyMerged = false;
            if (hasMerged) {
              if (lookupMergedName(definition.name) !== undefined) {
                hasAnyMerged = true;
              } else {
                for (let i = 0; i < tpl.bodyNames.length; i++) {
                  if (lookupMergedName(tpl.bodyNames[i]) !== undefined) {
                    hasAnyMerged = true;
                    break;
                  }
                }
              }
            }
            if (hasAnyMerged) {
              allTemplated = false;
              break;
            }
            const tailBeforeDef = unitsNames.getTailNamedCount();
            const chunks = tpl.chunks;
            const seqParts = tpl.seqParts;
            let renamedText: string;
            const reads = tpl.baseReads.slice();
            const defCollected: string[] = [];
            if (seqParts.length === 0) {
              renamedText = rawDefText;
            } else if (seqParts.length === 1) {
              const found = unitsNames.getSequence(seqParts[0]);
              const uName = unitsNames.getName(found);
              if (found.nameId === -1) found.nameId = store.getTextId(uName);
              else if (!store.textIds.has(uName)) store.textIds.set(uName, found.nameId);
              renamedText = header + chunks[0] + uName + chunks[1];
              reads.push(uName);
              defCollected.push(uName);
              collectedSet.add(uName);
              addCollectedText(uName);
            } else {
              const outParts: string[] = Array.from({ length: seqParts.length * 2 + 2 });
              outParts[0] = header;
              outParts[1] = chunks[0];
              const seenUnitNames = new Set<string>();
              for (let i = 0; i < seqParts.length; i++) {
                const found = unitsNames.getSequence(seqParts[i]);
                const uName = unitsNames.getName(found);
                if (found.nameId === -1) found.nameId = store.getTextId(uName);
                else if (!store.textIds.has(uName)) store.textIds.set(uName, found.nameId);
                outParts[i * 2 + 2] = uName;
                outParts[i * 2 + 3] = chunks[i + 1];
                if (!seenUnitNames.has(uName)) {
                  seenUnitNames.add(uName);
                  reads.push(uName);
                  defCollected.push(uName);
                  collectedSet.add(uName);
                  addCollectedText(uName);
                }
              }
              renamedText = outParts.join("");
            }
            const defNonUnitNames: string[] = [definition.name];
            nonUnitBaseSet.add(definition.name);
            defCollected.push(definition.name);
            collectedSet.add(definition.name);
            addCollectedText(definition.name);
            for (let i = 0; i < tpl.bodyNames.length; i++) {
              const bn = tpl.bodyNames[i];
              defNonUnitNames.push(bn);
              nonUnitBaseSet.add(bn);
              defCollected.push(bn);
              collectedSet.add(bn);
              addCollectedText(bn);
            }
            const len = 1 + renamedText.length;
            totalLen += len;
            fastCollectCtx.lengthUpperBound += len;
            const item: NamedDefinition = {
              definition: { ...definition, text: renamedText },
              names: emptyNames,
              reads,
            };
            if (unitsNames.getTailNamedCount() === tailBeforeDef && perDefCache.size < 4096) {
              perDefCache.set(rawDefText, {
                item,
                collectedTexts: defCollected,
                nonUnitBaseNames: defNonUnitNames,
                len,
              });
            }
            rawTexts.push(rawDefText);
            items.push(item);
            builtMap.set(idx, item);
          }
          if (allTemplated) {
            precompactedIntlMap = builtMap;
            const newUnits = unitsNames.snapshotTailNamedFrom(tailStart);
            if (snapBlocks === undefined) {
              snapBlocks = new Map();
              compactIntlBlockCache.set(activeSnap, snapBlocks);
            }
            if (snapBlocks.size >= 4) {
              const oldest = snapBlocks.keys().next().value;
              if (oldest !== undefined) snapBlocks.delete(oldest);
            }
            snapBlocks.set(blockKey, {
              rawTexts,
              items,
              newUnits,
              collectedTexts: [...collectedSet],
              nonUnitBaseNames: [...nonUnitBaseSet],
              totalLengthUpperBound: totalLen,
            });
          } else {
            // Partial build before encountering a merged name: still keep already-built items.
            precompactedIntlMap = builtMap;
          }
        }
      }
    }
    for (let index = prefixDefCount; index < folded.length; index++) {
      const definition = folded[index];
      if (isDefinitionMerged(definition)) continue;
      if (precompactedIntlMap !== undefined) {
        const pre = precompactedIntlMap.get(index);
        if (pre !== undefined) {
          kept.push(pre);
          continue;
        }
      }
      if (definition.code === undefined) {
        if (INTL_TEXT_DEF_NAME_RE.test(definition.name) && definition.text !== undefined) {
          const rawDefText = definition.text;
          const eqPos = rawDefText.indexOf(" ==");
          if (eqPos > 0) {
            const head = rawDefText.slice(0, eqPos + 3);
            const tpl = getIntlBodyTemplate(rawDefText.slice(eqPos + 3));
            let hasAnyMerged = hasMerged && lookupMergedName(definition.name) !== undefined;
            if (hasMerged && !hasAnyMerged) {
              for (let i = 0; i < tpl.bodyNames.length; i++) {
                if (lookupMergedName(tpl.bodyNames[i]) !== undefined) {
                  hasAnyMerged = true;
                  break;
                }
              }
            }
            if (!hasAnyMerged) {
              const chunks = tpl.chunks;
              const seqParts = tpl.seqParts;
              let renamedText = head + chunks[0];
              const reads = tpl.baseReads.slice();
              const seenUnitNames = new Set<string>();
              for (let i = 0; i < seqParts.length; i++) {
                const found = unitsNames.getSequence(seqParts[i]);
                const uName = unitsNames.getName(found);
                if (found.nameId === -1) found.nameId = store.getTextId(uName);
                else if (!store.textIds.has(uName)) store.textIds.set(uName, found.nameId);
                renamedText += uName + chunks[i + 1];
                if (!seenUnitNames.has(uName)) {
                  seenUnitNames.add(uName);
                  reads.push(uName);
                  addCollectedText(uName);
                }
              }
              addCollectedText(definition.name);
              for (let i = 0; i < tpl.bodyNames.length; i++) addCollectedText(tpl.bodyNames[i]);
              fastCollectCtx.lengthUpperBound += 1 + renamedText.length;
              kept.push({
                definition: { ...definition, text: renamedText },
                names: emptyNames,
                reads,
              });
              continue;
            }
          }
        }
        const renamedText = unitsNames.renameText(rename(definition.text ?? ""));
        fastCollectCtx.lengthUpperBound += 1 + renamedText.length;
        const textWords = getTextWords({ ...definition, text: renamedText });
        for (let wordIndex = 0; wordIndex < textWords.names.length; wordIndex++) {
          addCollectedText(textWords.names[wordIndex]);
        }
        kept.push(textWords);
        continue;
      }
      const seqStart = index === prefixDefCount ? tailSeqStart : sequenceEnds[index - 1];
      const seqEnd = sequenceEnds[index];
      for (let position = seqStart; position < seqEnd; position++) {
        const sequence = tailSequences[position - tailSeqStart];
        if (!isInlined(sequence)) {
          const seqNode = sequenceNodes[position];
          nameSequence(seqNode, sequence);
          const unitId = store.names[seqNode];
          ensureTextTables(unitId);
          fastCollectCtx.textFlags[unitId] |= 1;
        }
      }
      const readStart = fastCollectCtx.readCount;
      const words: NamedDefinition = {
        definition,
        names: emptyNames,
        reads: emptyReads,
        readStart,
        readEnd: readStart,
      };
      fastCollectCtx.epoch++;
      fastCollectCtx.renameIds = renameIds;
      walker.walkCollectFast(definition.code, fastCollectCtx);
      words.readEnd = fastCollectCtx.readCount;
      kept.push(words);
    }
    const tailUnitsDefinitions = unitsNames.getDefinitions((name, code) => {
      const readStart = fastCollectCtx.readCount;
      const definition: CodeDefinition = { name, arity: 0, code };
      const words: NamedDefinition = {
        definition,
        names: emptyNames,
        reads: emptyReads,
        readStart,
        readEnd: readStart,
      };
      fastCollectCtx.epoch++;
      fastCollectCtx.renameIds = undefined;
      walker.walkCollectFast(code, fastCollectCtx);
      words.readEnd = fastCollectCtx.readCount;
      return words;
    }, prefixUnitsDefinitions.length);
    const finalReadBuf = fastCollectCtx.readBuf;
    for (let i = 0; i < prefixUnitsDefinitions.length; i++) {
      prefixUnitsDefinitions[i].readIdsBuf = finalReadBuf;
    }
    for (let i = 0; i < tailUnitsDefinitions.length; i++) {
      tailUnitsDefinitions[i].readIdsBuf = finalReadBuf;
    }
    for (let i = 0; i < kept.length; i++) {
      if (kept[i].readStart !== undefined) kept[i].readIdsBuf = finalReadBuf;
    }
    collectedNames.lengthUpperBound = fastCollectCtx.lengthUpperBound;
    collectedNames.promotedCount = 0;
    collectedNames.prefixUnitsCount = prefixUnitsDefinitions.length;
    collectedNames.totalUnitsCount = prefixUnitsDefinitions.length + tailUnitsDefinitions.length;
    collectedNames.keptPrefixCount = keptPrefixCount;
    return [...prefixUnitsDefinitions, ...tailUnitsDefinitions, ...kept];
  }
  store.materializeDeferredPrefix();
  for (let index = 0; index < definitions.length; index++) {
    folded[index] = foldDefinition(definitions[index]);
    sequenceEnds[index] = sequenceNodes.length;
  }
  const sequences: UnitsSequence[] = [];
  sequences.length = sequenceNodes.length;
  for (let index = 0; index < folded.length; index++) {
    if (isDefinitionMerged(folded[index])) continue;
    for (
      let position = index === 0 ? 0 : sequenceEnds[index - 1];
      position < sequenceEnds[index];
      position++
    ) {
      const node = sequenceNodes[position];
      const sequence = unitsNames.getSequence(
        store.kinds[node] === CODE_KINDS.Units
          ? store.getName(node)
          : Array.from({ length: store.counts[node] }, (_value, offset) =>
              store.getName(store.getOperand(node, offset)),
            ),
      );
      sequences[position] = sequence;
      sequence.uses++;
    }
  }
  const renameIds = hasMerged ? mergedIds : undefined;
  if (options.isRowsMoved) {
    store.materializeDeferredPrefix();
    store.moveRows();
  }
  const kept: NamedDefinition[] = [];
  if (options.isRowsMoved) {
    let currentNames: string[] = [];
    let currentReads: string[] = [];
    const onExactTextId = (textId: number) => {
      const word = store.texts[textId];
      currentNames.push(word);
      currentReads.push(word);
    };
    const onExactWord = (word: string, isInString: boolean) => {
      currentNames.push(word);
      if (!isInString) currentReads.push(word);
    };
    for (let index = 0; index < folded.length; index++) {
      const definition = folded[index];
      if (isDefinitionMerged(definition)) continue;
      if (definition.code === undefined) {
        const renamedText = unitsNames.renameText(rename(definition.text ?? ""));
        kept.push(
          getTextWords({
            ...definition,
            text: renamedText,
          }),
        );
        continue;
      }
      const seqStart = index === 0 ? 0 : sequenceEnds[index - 1];
      const seqEnd = sequenceEnds[index];
      for (let position = seqStart; position < seqEnd; position++) {
        const sequence = sequences[position];
        if (!isInlined(sequence)) nameSequence(sequenceNodes[position], sequence);
      }
      const words = getStoredWords(store, definition);
      if (!store.textIds.has(definition.name)) {
        store.textIds.set(definition.name, store.names[definition.code]);
      }
      currentNames = words.names;
      currentReads = words.reads;
      walker.walkCollect(definition.code, undefined, onExactTextId, onExactWord, false, renameIds);
      kept.push(words);
    }
    const exactUnits = unitsNames.getDefinitions((name, code) => {
      const words = getStoredWords(store, { name, arity: 0, code });
      if (!store.textIds.has(name)) store.textIds.set(name, store.names[code]);
      currentNames = words.names;
      currentReads = words.reads;
      walker.walkCollect(code, undefined, onExactTextId, onExactWord);
      return words;
    });
    return [...exactUnits, ...kept];
  }
  const textCapacity = Math.max(256, store.texts.length * 2);
  let textFlags = new Uint8Array(textCapacity);
  for (let index = 0; index < folded.length; index++) {
    const definition = folded[index];
    if (!isDefinitionMerged(definition)) {
      const id =
        definition.code !== undefined
          ? store.names[definition.code]
          : store.getTextId(definition.name);
      if (id >= textFlags.length) {
        let nextLength = textFlags.length;
        while (nextLength <= id) nextLength *= 2;
        const nextFlags = new Uint8Array(nextLength);
        nextFlags.set(textFlags);
        textFlags = nextFlags;
      }
      textFlags[id] = 1;
    }
  }
  const seenReadEpoch = new Int32Array(textFlags.length);
  const ensureTextTables = (id: number) => {
    if (id < fastCollectCtx.textFlags.length) return;
    let nextLength = fastCollectCtx.textFlags.length;
    while (nextLength <= id) nextLength *= 2;
    const nextFlags = new Uint8Array(nextLength);
    nextFlags.set(fastCollectCtx.textFlags);
    fastCollectCtx.textFlags = nextFlags;
    const nextEpoch = new Int32Array(nextLength);
    nextEpoch.set(fastCollectCtx.seenReadEpoch);
    fastCollectCtx.seenReadEpoch = nextEpoch;
  };
  const seenGlobalStrings = new Set<string>();
  const collectedList = collectedNames?.list;
  const addCollectedText = (word: string) => {
    if (collectedList === undefined) return;
    const id = store.textIds.get(word);
    if (id !== undefined) {
      if (id >= fastCollectCtx.textFlags.length) ensureTextTables(id);
      if ((fastCollectCtx.textFlags[id] & 2) === 0) {
        fastCollectCtx.textFlags[id] |= 2;
        collectedList.push(word);
      }
      return;
    }
    if (!seenGlobalStrings.has(word)) {
      seenGlobalStrings.add(word);
      collectedList.push(word);
    }
  };
  if (collectedNames !== undefined) collectedNames.add = addCollectedText;
  const onFastWord = (word: string, isInString: boolean) => {
    const wordId = store.textIds.get(word);
    if (wordId !== undefined) {
      if (wordId >= fastCollectCtx.textFlags.length) ensureTextTables(wordId);
      const flags = fastCollectCtx.textFlags[wordId];
      if ((flags & 2) === 0) {
        fastCollectCtx.textFlags[wordId] = flags | 2;
        if (fastCollectCtx.currentNames !== undefined) fastCollectCtx.currentNames.push(word);
        if (collectedList !== undefined) collectedList.push(word);
      }
      if (
        !isInString &&
        (flags & 1) !== 0 &&
        fastCollectCtx.seenReadEpoch[wordId] !== fastCollectCtx.epoch
      ) {
        fastCollectCtx.seenReadEpoch[wordId] = fastCollectCtx.epoch;
        let readBuf = fastCollectCtx.readBuf;
        const readCount = fastCollectCtx.readCount;
        if (readCount === readBuf.length) readBuf = fastCollectCtx.growReadBuf();
        readBuf[readCount] = wordId;
        fastCollectCtx.readCount = readCount + 1;
      }
      return;
    }
    if (!seenGlobalStrings.has(word)) {
      seenGlobalStrings.add(word);
      if (fastCollectCtx.currentNames !== undefined) fastCollectCtx.currentNames.push(word);
      if (collectedList !== undefined) collectedList.push(word);
    }
  };
  const emptyNames: string[] = [];
  const emptyReads: string[] = [];
  let packedReadBuf = new Int32Array(Math.max(1024, folded.length * 4));
  const growReadBuf = () => {
    const next = new Int32Array(packedReadBuf.length * 2);
    next.set(packedReadBuf);
    packedReadBuf = next;
    fastCollectCtx.readBuf = next;
    return next;
  };
  const fastCollectCtx = {
    textFlags,
    seenReadEpoch,
    ensureTextTables,
    epoch: 0,
    currentNames: collectedList === undefined ? ([] as string[]) : undefined,
    readBuf: packedReadBuf,
    readCount: 0,
    growReadBuf,
    collectedList,
    seenGlobalStrings,
    onTextWord: onFastWord,
    renameIds,
    lengthUpperBound: -1,
  };
  for (let index = 0; index < folded.length; index++) {
    const definition = folded[index];
    if (isDefinitionMerged(definition)) continue;
    if (definition.code === undefined) {
      const renamedText = unitsNames.renameText(rename(definition.text ?? ""));
      fastCollectCtx.lengthUpperBound += 1 + renamedText.length;
      const textWords = getTextWords({ ...definition, text: renamedText });
      if (collectedList !== undefined) {
        for (let wordIndex = 0; wordIndex < textWords.names.length; wordIndex++) {
          addCollectedText(textWords.names[wordIndex]);
        }
      }
      kept.push(textWords);
      continue;
    }
    const seqStart = index === 0 ? 0 : sequenceEnds[index - 1];
    const seqEnd = sequenceEnds[index];
    for (let position = seqStart; position < seqEnd; position++) {
      const sequence = sequences[position];
      if (!isInlined(sequence)) {
        const seqNode = sequenceNodes[position];
        nameSequence(seqNode, sequence);
        const unitId = store.names[seqNode];
        ensureTextTables(unitId);
        fastCollectCtx.textFlags[unitId] |= 1;
      }
    }
    const readStart = fastCollectCtx.readCount;
    let words: NamedDefinition;
    if (collectedList !== undefined) {
      words = {
        definition,
        names: emptyNames,
        reads: emptyReads,
        readStart,
        readEnd: readStart,
      };
      fastCollectCtx.currentNames = undefined;
    } else {
      words = getStoredWords(store, definition);
      words.readStart = readStart;
      words.readEnd = readStart;
      fastCollectCtx.currentNames = words.names;
    }
    fastCollectCtx.epoch++;
    fastCollectCtx.renameIds = renameIds;
    walker.walkCollectFast(definition.code, fastCollectCtx);
    words.readEnd = fastCollectCtx.readCount;
    kept.push(words);
  }
  const unitsDefinitions = unitsNames.getDefinitions((name, code) => {
    const readStart = fastCollectCtx.readCount;
    const definition: CodeDefinition = { name, arity: 0, code };
    let words: NamedDefinition;
    if (collectedList !== undefined) {
      words = {
        definition,
        names: emptyNames,
        reads: emptyReads,
        readStart,
        readEnd: readStart,
      };
      fastCollectCtx.currentNames = undefined;
    } else {
      words = getStoredWords(store, definition);
      words.readStart = readStart;
      words.readEnd = readStart;
      fastCollectCtx.currentNames = words.names;
    }
    fastCollectCtx.epoch++;
    fastCollectCtx.renameIds = undefined;
    walker.walkCollectFast(code, fastCollectCtx);
    words.readEnd = fastCollectCtx.readCount;
    return words;
  });
  const finalReadBuf = fastCollectCtx.readBuf;
  for (let i = 0; i < unitsDefinitions.length; i++) unitsDefinitions[i].readIdsBuf = finalReadBuf;
  for (let i = 0; i < kept.length; i++) {
    if (kept[i].readStart !== undefined) kept[i].readIdsBuf = finalReadBuf;
  }
  if (collectedNames !== undefined) {
    collectedNames.lengthUpperBound = fastCollectCtx.lengthUpperBound;
  }
  return [...unitsDefinitions, ...kept];
};

const keepNode = (expression: Expression) => expression;

interface DefinitionBlock {
  sorted: CodeDefinition[];
  recursive: Set<string>;
}

interface DefBlocksPrefixHint {
  readonly key: string;
  readonly prefixBlockCount: number;
  readonly prefixUnitsCount: number;
  readonly totalUnitsCount: number;
  readonly keptPrefixCount: number;
}

interface DefBlocksPrefixSnapshot {
  readonly prefixBlockCount: number;
  readonly prefixUnitsCount: number;
  readonly keptPrefixCount: number;
  readonly blocks: readonly {
    readonly refs: Int32Array;
    readonly recursive: readonly string[];
  }[];
  readonly placedPrefixUnits: Uint8Array;
  readonly placedKeptPrefix: Uint8Array;
}

const MAX_DEF_BLOCKS_PREFIX_CACHE = 16;
const defBlocksPrefixCache = new Map<string, DefBlocksPrefixSnapshot>();

const getDefBlocksPrefixSnapshot = (key: string): DefBlocksPrefixSnapshot | undefined => {
  const hit = defBlocksPrefixCache.get(key);
  if (hit !== undefined) {
    defBlocksPrefixCache.delete(key);
    defBlocksPrefixCache.set(key, hit);
  }
  return hit;
};

const saveDefBlocksPrefixSnapshot = (key: string, snapshot: DefBlocksPrefixSnapshot) => {
  if (defBlocksPrefixCache.size >= MAX_DEF_BLOCKS_PREFIX_CACHE) {
    const oldest = defBlocksPrefixCache.keys().next().value;
    if (oldest !== undefined) defBlocksPrefixCache.delete(oldest);
  }
  defBlocksPrefixCache.set(key, snapshot);
};

let defBlockIndexScratch = new Int32Array(0);
let defBlockTouchedScratch = new Int32Array(1024);
let defBlockScratchInUse = false;

const getDefinitionBlocks = (
  definitions: readonly NamedDefinition[],
  blockCount: number,
  fillRanks: (
    definitions: readonly NamedDefinition[],
    blocks: Int32Array,
    rankPositions: Int32Array,
  ) => void,
  prefixHint?: DefBlocksPrefixHint,
) => {
  const count = definitions.length;
  const store = getCodeStore();
  const textIds = store.textIds;
  if (prefixHint !== undefined && prefixHint.prefixBlockCount > 0) {
    const snap = getDefBlocksPrefixSnapshot(prefixHint.key);
    if (
      snap !== undefined &&
      snap.prefixBlockCount === prefixHint.prefixBlockCount &&
      snap.prefixUnitsCount === prefixHint.prefixUnitsCount &&
      snap.keptPrefixCount === prefixHint.keptPrefixCount
    ) {
      const pUnits = prefixHint.prefixUnitsCount;
      const tUnits = prefixHint.totalUnitsCount;
      const kPrefix = prefixHint.keptPrefixCount;
      const pBlocks = prefixHint.prefixBlockCount;
      const result = Array.from({ length: blockCount + 1 }, (): DefinitionBlock => ({
        sorted: [],
        recursive: new Set(),
      }));
      for (let b = 0; b < pBlocks; b++) {
        const snapBlock = snap.blocks[b];
        const refs = snapBlock.refs;
        // eslint-disable-next-line unicorn/no-new-array
        const sorted = new Array<CodeDefinition>(refs.length);
        for (let i = 0; i < refs.length; i++) {
          const r = refs[i];
          sorted[i] =
            r >= 0 ? definitions[r].definition : definitions[tUnits + (-r - 1)].definition;
        }
        result[b] = { sorted, recursive: new Set(snapBlock.recursive) };
      }
      const tailDefs: NamedDefinition[] = [];
      for (let i = 0; i < pUnits; i++) {
        if (snap.placedPrefixUnits[i] === 0) tailDefs.push(definitions[i]);
      }
      for (let i = pUnits; i < tUnits; i++) tailDefs.push(definitions[i]);
      for (let i = 0; i < kPrefix; i++) {
        if (snap.placedKeptPrefix[i] === 0) tailDefs.push(definitions[tUnits + i]);
      }
      for (let i = tUnits + kPrefix; i < count; i++) tailDefs.push(definitions[i]);
      const tailBlocks = getDefinitionBlocks(tailDefs, blockCount, fillRanks);
      for (let b = 0; b < pBlocks; b++) {
        if (tailBlocks[b].sorted.length > 0) {
          for (let i = 0; i < tailBlocks[b].sorted.length; i++) {
            result[b].sorted.push(tailBlocks[b].sorted[i]);
          }
          for (const rec of tailBlocks[b].recursive) result[b].recursive.add(rec);
        }
      }
      for (let b = pBlocks; b <= blockCount; b++) result[b] = tailBlocks[b];
      return result;
    }
  }
  const textLen = store.texts.length;
  const useScratch = !defBlockScratchInUse;
  let defIndexByTextId: Int32Array;
  let touchedLen = 0;
  if (useScratch) {
    defBlockScratchInUse = true;
    if (defBlockIndexScratch.length < textLen) {
      let nextCap = Math.max(4096, defBlockIndexScratch.length * 2);
      while (nextCap < textLen) nextCap *= 2;
      const grown = new Int32Array(nextCap);
      grown.fill(-1);
      defBlockIndexScratch = grown;
    }
    defIndexByTextId = defBlockIndexScratch;
    if (defBlockTouchedScratch.length < count) {
      let nextCap = defBlockTouchedScratch.length * 2;
      while (nextCap < count) nextCap *= 2;
      defBlockTouchedScratch = new Int32Array(nextCap);
    }
  } else {
    defIndexByTextId = new Int32Array(textLen);
    defIndexByTextId.fill(-1);
  }
  const readStarts = new Int32Array(count + 1);
  let reads = new Int32Array(Math.max(1024, count * 4));
  let readLength = 0;
  let readsCap = reads.length;
  const growReads = (needed: number) => {
    let nextCap = readsCap;
    while (nextCap < needed) nextCap *= 2;
    const grown = new Int32Array(nextCap);
    grown.set(reads);
    reads = grown;
    readsCap = nextCap;
  };
  try {
    let fallbackIndexes: Map<string, number> | undefined;
    let minNameLength = Infinity;
    for (let index = 0; index < count; index++) {
      const definition = definitions[index].definition;
      const defName = definition.name;
      const textId =
        definition.code !== undefined ? store.names[definition.code] : textIds.get(defName);
      if (textId !== undefined && textId < textLen) {
        if (useScratch && defIndexByTextId[textId] === -1) {
          defBlockTouchedScratch[touchedLen++] = textId;
        }
        defIndexByTextId[textId] = index;
      } else {
        fallbackIndexes ??= new Map();
        fallbackIndexes.set(defName, index);
      }
      if (defName.length < minNameLength) minNameLength = defName.length;
    }
    const hasCompleteTextIds = textIds.size === textLen;
    let unindexedCodeDefs: Map<string, number> | undefined;
    let builtUnindexedCodeDefs = hasCompleteTextIds;
    for (let index = 0; index < count; index++) {
      const item = definitions[index];
      const readIdsBuf = item.readIdsBuf;
      if (readIdsBuf !== undefined) {
        const rStart = item.readStart ?? 0;
        const rEnd = item.readEnd ?? rStart;
        if (readLength + (rEnd - rStart) > readsCap) growReads(readLength + (rEnd - rStart));
        for (let readIndex = rStart; readIndex < rEnd; readIndex++) {
          const textId = readIdsBuf[readIndex];
          if (textId < textLen) {
            const read = defIndexByTextId[textId];
            if (read >= 0) reads[readLength++] = read;
          }
        }
      } else if (item.readTextIds !== undefined) {
        const readTextIds = item.readTextIds;
        const rtLen = readTextIds.length;
        if (readLength + rtLen > readsCap) growReads(readLength + rtLen);
        for (let readIndex = 0; readIndex < rtLen; readIndex++) {
          const textId = readTextIds[readIndex];
          if (textId < textLen) {
            const read = defIndexByTextId[textId];
            if (read >= 0) reads[readLength++] = read;
          }
        }
      }
      const defReads = item.reads;
      if (defReads.length > 0) {
        if (readLength + defReads.length > readsCap) growReads(readLength + defReads.length);
        for (let readIndex = 0; readIndex < defReads.length; readIndex++) {
          const name = defReads[readIndex];
          if (name.length < minNameLength) continue;
          const textId = textIds.get(name);
          if (textId !== undefined && textId < textLen) {
            const read = defIndexByTextId[textId];
            if (read >= 0) reads[readLength++] = read;
          } else {
            const fallback = fallbackIndexes?.get(name);
            if (fallback !== undefined) {
              reads[readLength++] = fallback;
            } else if (!hasCompleteTextIds) {
              if (!builtUnindexedCodeDefs) {
                builtUnindexedCodeDefs = true;
                const needNames = new Set<string>();
                for (let ri = index; ri < count; ri++) {
                  const rList = definitions[ri].reads;
                  for (let j = 0; j < rList.length; j++) {
                    const rn = rList[j];
                    if (
                      rn.length >= minNameLength &&
                      !textIds.has(rn) &&
                      !fallbackIndexes?.has(rn)
                    ) {
                      needNames.add(rn);
                    }
                  }
                }
                if (needNames.size > 0) {
                  for (let di = 0; di < count; di++) {
                    const def = definitions[di].definition;
                    if (def.code !== undefined && needNames.has(def.name)) {
                      unindexedCodeDefs ??= new Map();
                      unindexedCodeDefs.set(def.name, di);
                    }
                  }
                }
              }
              const unindexed = unindexedCodeDefs?.get(name);
              if (unindexed !== undefined) reads[readLength++] = unindexed;
            }
          }
        }
      }
      readStarts[index + 1] = readLength;
    }
  } finally {
    if (useScratch) {
      for (let i = 0; i < touchedLen; i++) defIndexByTextId[defBlockTouchedScratch[i]] = -1;
      defBlockScratchInUse = false;
    }
  }
  const blocks = new Int32Array(count);
  const rankPositions = new Int32Array(count);
  fillRanks(definitions, blocks, rankPositions);
  let pending = new Int32Array(Math.max(256, count));
  let pendingLength = 0;
  for (let index = 0; index < count; index++) {
    if (blocks[index] < blockCount && readStarts[index] < readStarts[index + 1]) {
      pending[pendingLength++] = index;
    }
  }
  while (pendingLength > 0) {
    const reader = pending[--pendingLength];
    const readerBlock = blocks[reader];
    const start = readStarts[reader];
    const end = readStarts[reader + 1];
    for (let position = start; position < end; position++) {
      const read = reads[position];
      if (blocks[read] > readerBlock) {
        blocks[read] = readerBlock;
        if (readStarts[read] < readStarts[read + 1]) {
          if (pendingLength === pending.length) {
            const grown = new Int32Array(pending.length * 2);
            grown.set(pending);
            pending = grown;
          }
          pending[pendingLength++] = read;
        }
      }
    }
  }
  const bucketCount = blockCount + 1;
  const bucketSizes = new Int32Array(bucketCount);
  const bucketLastRank = new Int32Array(bucketCount);
  const bucketNeedsSort = new Uint8Array(bucketCount);
  for (let index = 0; index < count; index++) {
    const blockIndex = blocks[index];
    const rank = rankPositions[index];
    if (bucketSizes[blockIndex] > 0 && rank < bucketLastRank[blockIndex]) {
      bucketNeedsSort[blockIndex] = 1;
    }
    bucketLastRank[blockIndex] = rank;
    bucketSizes[blockIndex]++;
  }
  const bucketStarts = new Int32Array(bucketCount + 1);
  for (let blockIndex = 0; blockIndex < bucketCount; blockIndex++) {
    bucketStarts[blockIndex + 1] = bucketStarts[blockIndex] + bucketSizes[blockIndex];
  }
  const bucketCursor = bucketStarts.slice(0, bucketCount);
  const roots = new Int32Array(count);
  for (let index = 0; index < count; index++) {
    const blockIndex = blocks[index];
    roots[bucketCursor[blockIndex]++] = index;
  }
  for (let blockIndex = 0; blockIndex < bucketCount; blockIndex++) {
    if (bucketNeedsSort[blockIndex] === 0) continue;
    const start = bucketStarts[blockIndex];
    const end = bucketStarts[blockIndex + 1];
    roots
      .subarray(start, end)
      .sort((left, right) => rankPositions[left] - rankPositions[right] || left - right);
  }
  const result = Array.from({ length: blockCount + 1 }, (): DefinitionBlock => ({
    sorted: [],
    recursive: new Set(),
  }));
  const states = new Uint8Array(count);
  const stack = new Int32Array(count);
  const positions = new Int32Array(count);
  for (let rootIndex = 0; rootIndex < count; rootIndex++) {
    const root = roots[rootIndex];
    if (states[root] !== 0) continue;
    const block = result[blocks[root]];
    const sorted = block.sorted;
    const rootBlock = blocks[root];
    if (readStarts[root] === readStarts[root + 1]) {
      states[root] = 2;
      sorted.push(definitions[root].definition);
      continue;
    }
    let sp = 1;
    states[root] = 1;
    stack[0] = root;
    positions[0] = readStarts[root];
    while (sp > 0) {
      const top = sp - 1;
      const node = stack[top];
      const position = positions[top];
      if (position === readStarts[node + 1]) {
        sp = top;
        states[node] = 2;
        sorted.push(definitions[node].definition);
        continue;
      }
      positions[top] = position + 1;
      const read = reads[position];
      if (blocks[read] !== rootBlock) continue;
      const readState = states[read];
      if (readState === 1) {
        block.recursive.add(definitions[read].definition.name);
        continue;
      }
      if (readState !== 0) continue;
      if (readStarts[read] === readStarts[read + 1]) {
        states[read] = 2;
        sorted.push(definitions[read].definition);
        continue;
      }
      states[read] = 1;
      stack[sp] = read;
      positions[sp] = readStarts[read];
      sp++;
    }
  }
  if (prefixHint !== undefined && prefixHint.prefixBlockCount > 0) {
    const pUnits = prefixHint.prefixUnitsCount;
    const tUnits = prefixHint.totalUnitsCount;
    const kPrefix = prefixHint.keptPrefixCount;
    const pBlocks = prefixHint.prefixBlockCount;
    const placedPrefixUnits = new Uint8Array(pUnits);
    const placedKeptPrefix = new Uint8Array(kPrefix);
    const defToIdx = new Map<CodeDefinition, number>();
    for (let i = 0; i < pUnits; i++) defToIdx.set(definitions[i].definition, i);
    for (let i = 0; i < kPrefix; i++) defToIdx.set(definitions[tUnits + i].definition, -(i + 1));
    const snapBlocks: { readonly refs: Int32Array; readonly recursive: readonly string[] }[] = [];
    let allPrefixOnly = true;
    for (let b = 0; b < pBlocks; b++) {
      const sorted = result[b].sorted;
      const refs = new Int32Array(sorted.length);
      for (let i = 0; i < sorted.length; i++) {
        const r = defToIdx.get(sorted[i]);
        if (r === undefined) {
          allPrefixOnly = false;
          break;
        }
        refs[i] = r;
        if (r >= 0) placedPrefixUnits[r] = 1;
        else placedKeptPrefix[-r - 1] = 1;
      }
      if (!allPrefixOnly) break;
      snapBlocks.push({ refs, recursive: [...result[b].recursive] });
    }
    if (allPrefixOnly) {
      saveDefBlocksPrefixSnapshot(prefixHint.key, {
        prefixBlockCount: pBlocks,
        prefixUnitsCount: pUnits,
        keptPrefixCount: kPrefix,
        blocks: snapBlocks,
        placedPrefixUnits,
        placedKeptPrefix,
      });
    }
  }
  return result;
};

interface CreateParseProgramOptions {
  isModule: boolean;
}

export const createParseProgram = (
  fileName: string,
  flags: CreateParseProgramOptions,
  getSourceFile: (languageVersion: ts.ScriptTarget | ts.CreateSourceFileOptions) => ts.SourceFile,
) =>
  ts.createProgram({
    rootNames: [fileName],
    options: {
      allowJs: true,
      noLib: true,
      noResolve: true,
      types: [],
      target: ts.ScriptTarget.ESNext,
      module: flags.isModule ? ts.ModuleKind.ESNext : ts.ModuleKind.Preserve,
      moduleDetection: flags.isModule
        ? ts.ModuleDetectionKind.Force
        : ts.ModuleDetectionKind.Legacy,
      alwaysStrict: false,
      ignoreDeprecations: "6.0",
      allowNonTsExtensions: true,
    },
    host: {
      jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
      getSourceFile: (name, languageVersion) =>
        name === fileName ? getSourceFile(languageVersion) : undefined,
      fileExists: (name) => name === fileName,
      readFile: () => undefined,
      getDefaultLibFileName: () => "lib.d.ts",
      writeFile: () => {},
      getCurrentDirectory: () => "/",
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => "\n",
    },
  });

const getErrors = (diagnostics: readonly ts.Diagnostic[]) =>
  diagnostics.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);

const canFastParseJsScript = (code: string, fileName: string): boolean => {
  const host = globalThis.process;
  const vm = host?.getBuiltinModule?.("node:vm");
  if (vm === undefined || host.versions.bun !== undefined) return false;
  try {
    new vm.Script(code, { filename: fileName });
    return true;
  } catch {
    // HACK: any error from V8 means that it can't run the file as a script
    return false;
  }
};

const getParsed = (
  code: string,
  fileName: string,
  options: { isModule: boolean },
  parsedFiles?: ReadonlyMap<string, ts.SourceFile>,
) => {
  const run = options.isModule ? getRunSourceFile(fileName, code) : undefined;
  if (run !== undefined) {
    return {
      sourceFile: run.file,
      errors: getErrors(run.errors),
    };
  }
  const parsed = options.isModule ? parsedFiles?.get(fileName) : undefined;
  if (parsed?.text === code) {
    return {
      sourceFile: parsed,
      errors: getErrors(
        createParseProgram(fileName, { isModule: true }, () => parsed).getSyntacticDiagnostics(
          parsed,
        ),
      ),
    };
  }
  const isJavaScript = !/\.[cm]?tsx?$/.test(fileName);
  if (isJavaScript && !options.isModule) {
    const sourceFile = ts.createSourceFile(
      fileName,
      code,
      {
        languageVersion: ts.ScriptTarget.ESNext,
        impliedNodeFormat: ts.ModuleKind.CommonJS,
        jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
      },
      true,
      ts.ScriptKind.JS,
    );
    const parseDiagnostics = (sourceFile as { parseDiagnostics?: readonly ts.Diagnostic[] })
      .parseDiagnostics;
    if (
      parseDiagnostics !== undefined &&
      parseDiagnostics.length === 0 &&
      canFastParseJsScript(code, fileName)
    ) {
      markVmAcceptedScript(sourceFile);
      return { sourceFile, errors: [] };
    }
    const program = createParseProgram(fileName, { isModule: false }, () => sourceFile);
    return {
      sourceFile,
      errors: getErrors(program.getSyntacticDiagnostics(sourceFile)),
    };
  }
  const program = createParseProgram(
    fileName,
    { isModule: options.isModule },
    (languageVersion) => {
      const parseOptions: ts.CreateSourceFileOptions =
        typeof languageVersion === "object"
          ? {
              ...languageVersion,
              impliedNodeFormat: options.isModule ? ts.ModuleKind.ESNext : ts.ModuleKind.CommonJS,
              jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
            }
          : {
              languageVersion,
              impliedNodeFormat: options.isModule ? ts.ModuleKind.ESNext : ts.ModuleKind.CommonJS,
              jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
            };
      return ts.createSourceFile(
        fileName,
        code,
        parseOptions,
        true,
        isJavaScript ? ts.ScriptKind.JS : undefined,
      );
    },
  );
  const sourceFile = program.getSourceFile(fileName);
  if (sourceFile === undefined) throw new TlaTypeScriptError(`Can't read ${fileName}`);
  return {
    sourceFile,
    errors: getErrors(program.getSyntacticDiagnostics(sourceFile)),
  };
};

const readScript = (text: string, fileName: string) => {
  const parsed = getParsed(text, fileName, { isModule: false });
  return parsed.errors.length === 0 && !isMisread(parsed.sourceFile)
    ? parsed.sourceFile
    : readJavaScript(parsed, { isScript: true }, (inner) =>
        getParsed(inner, fileName, { isModule: false }),
      );
};

interface EvalContext {
  head: string;
  tail: string;
}

const getEvalContext = (key: EvalKey): EvalContext | undefined => {
  const member = key.hasSuperCall
    ? { head: "constructor() {\n", tail: "\n}" }
    : key.hasSuperProperty
      ? { head: "m() {\n", tail: "\n}" }
      : key.isInFunction
        ? { head: "m() { (function () {\n", tail: "\n}) }" }
        : undefined;
  if (member === undefined) return undefined;
  if (key.hasSuperCall || key.privateNames.length > 0) {
    return {
      head: `(class${key.hasSuperCall ? " extends Object" : ""} { ${key.privateNames.map((name) => `${name}; `).join("")}${member.head}`,
      tail: `${member.tail} })`,
    };
  }
  const strict = key.isStrict ? '"use strict";\n' : "";
  return key.hasSuperProperty
    ? { head: `${strict}({ m() {\n`, tail: "\n} })" }
    : { head: `${strict}(function () {\n`, tail: "\n})" };
};

const hasOuterReturn = (node: ts.Node): boolean =>
  isReturnStatement(node) ||
  (!isFunctionLike(node) && !isClassLike(node) && (forEachChild(node, hasOuterReturn) ?? false));

const findContextBody = (node: ts.Node, start: number, end: number): ts.Node | undefined =>
  isBlock(node) && node.getStart() === start && node.end === end
    ? node
    : forEachChild(node, (child) => findContextBody(child, start, end));

const getEvalBody = (source: string) => (source.startsWith("#!") ? `//${source.slice(2)}` : source);

// V8 parses a direct eval with the new.target, super and private names of its caller's scope.
const parseEvalSource = (key: EvalKey): EvalParse => {
  const source = getEvalBody(key.source);
  const context = getEvalContext(key);
  if (
    context === undefined
      ? isScriptRejected(key.isStrict ? `"use strict";\n${source}` : key.source)
      : isScriptRejected(`${context.head}${source}${context.tail}`)
  ) {
    return { kind: "rejected" };
  }
  const sourceFile = readScript(key.source, "eval.js");
  if (context === undefined) {
    return sourceFile === undefined ? { kind: "unknown" } : { kind: "parsed", sourceFile };
  }
  const contextFile = readScript(
    `${context.head}${getEvalBody(sourceFile?.text ?? key.source)}${context.tail}`,
    "eval.js",
  );
  if (
    contextFile !== undefined &&
    findContextBody(
      contextFile,
      context.head.length - 2,
      context.head.length + key.source.length + 2,
    ) === undefined
  ) {
    return { kind: "rejected" };
  }
  if (sourceFile === undefined || contextFile === undefined) return { kind: "unknown" };
  return hasOuterReturn(sourceFile) ||
    sourceFile.statements.some(
      (statement) => isVariableStatement(statement) && isUsing(statement.declarationList),
    )
    ? { kind: "rejected" }
    : { kind: "parsed", sourceFile };
};

const parseAgentModule = (source: string): EvalParse => {
  const sourceFile = ts.createSourceFile(
    "module.mjs",
    source,
    { languageVersion: ts.ScriptTarget.ESNext, impliedNodeFormat: ts.ModuleKind.ESNext },
    true,
    ts.ScriptKind.JS,
  );
  if (
    hasEarlyError(sourceFile, undefined) ||
    sourceFile.statements.some(
      (statement) => isImportDeclaration(statement) && isSourceImport(statement.importClause),
    )
  ) {
    return { kind: "rejected" };
  }
  const parsed = getParsed(source, "module.mjs", { isModule: true });
  const read =
    parsed.errors.length === 0
      ? parsed.sourceFile
      : readJavaScript(parsed, { isScript: false }, (text) =>
          getParsed(text, "module.mjs", { isModule: true }),
        );
  return read === undefined ? { kind: "unknown" } : { kind: "parsed", sourceFile: read };
};

const parseAgentSource = (source: string, isModule: boolean): EvalParse => {
  if (isModule) return parseAgentModule(source);
  if (isScriptRejected(source)) return { kind: "rejected" };
  const sourceFile = readScript(source, "agent.js");
  return sourceFile === undefined ? { kind: "unknown" } : { kind: "parsed", sourceFile };
};

const FUNCTION_PREFIXES = {
  normal: "function",
  generator: "function*",
  async: "async function",
  asyncGenerator: "async function*",
};

const parseFunctionSource = (key: FunctionKey): FunctionParse => {
  const head = `(${FUNCTION_PREFIXES[key.kind]} anonymous(${key.params}\n) `;
  const text = `${head}{\n${key.body}\n})`;
  if (isScriptRejected(text)) return { kind: "rejected" };
  const sourceFile = readScript(text, "function.js");
  if (sourceFile === undefined) return { kind: "unknown" };
  const statement = sourceFile.statements[0];
  const expression =
    sourceFile.statements.length === 1 &&
    isExpressionStatement(statement) &&
    isParenthesizedExpression(statement.expression)
      ? statement.expression.expression
      : undefined;
  // V8 rejects parameters or a body that ends the function early, as each must parse alone.
  return expression !== undefined &&
    isFunctionExpression(expression) &&
    expression.body.getStart() === head.length &&
    expression.end === text.length - 1
    ? { kind: "parsed", node: expression }
    : { kind: "rejected" };
};

const parseCode = (
  code: string,
  fileName: string,
  isModule: boolean,
  isImported: boolean,
  parsedFiles: ReadonlyMap<string, ts.SourceFile> | undefined,
) => {
  const parsed = getParsed(code, fileName, { isModule }, parsedFiles);
  const error = parsed.errors.at(0);
  const isJavaScript = !/\.[cm]?tsx?$/.test(fileName);
  const isRead =
    isJavaScript && (error !== undefined || (!isModule && isMisread(parsed.sourceFile)));
  if (!isRead) {
    if (error === undefined) return { sourceFile: parsed.sourceFile, isRespelled: false };
    throw new TlaTypeScriptError(
      ts.flattenDiagnosticMessageText(error.messageText, "\n"),
      parsed.sourceFile,
      error.start,
    );
  }
  const read = readJavaScript(parsed, { isScript: !isModule }, (text) =>
    getParsed(text, fileName, { isModule }),
  );
  const isRejected =
    (read !== undefined || isImported || error === undefined) &&
    hasEarlyError(
      ts.createSourceFile(
        fileName,
        code,
        {
          languageVersion: ts.ScriptTarget.ESNext,
          impliedNodeFormat: isModule ? ts.ModuleKind.ESNext : ts.ModuleKind.CommonJS,
        },
        true,
        ts.ScriptKind.JS,
      ),
      undefined,
    );
  if (read !== undefined && !isRejected) return { sourceFile: read, isRespelled: true };
  // Node rejects it, and the file's load reports the SyntaxError.
  if (isRejected && (isImported || error === undefined)) {
    return { sourceFile: parsed.sourceFile, isRespelled: false };
  }
  throw new TlaTypeScriptError(
    error === undefined
      ? `tla-ts can't read ${fileName}`
      : ts.flattenDiagnosticMessageText(error.messageText, "\n"),
    parsed.sourceFile,
    error?.start,
  );
};

interface TranspileOptions {
  wrapper?: string[];
  isImported?: boolean;
  isStripped?: boolean;
  parsedFiles?: ReadonlyMap<string, ts.SourceFile>;
}

const transpile = (
  source: string,
  fileName: string,
  isModule: boolean,
  names: ParsedNames,
  options: TranspileOptions = {},
) => {
  const wrapper = options.wrapper ?? ["", ""];
  const isTypeScript = /\.[cm]?ts$/.test(fileName);
  if (!isTypeScript) names.wrapped.set(fileName, wrapper[0].length);
  const parsed = parseCode(
    isTypeScript ? source : `${wrapper[0]}${source}${wrapper[1]}`,
    fileName,
    isModule,
    options.isImported ?? false,
    options.parsedFiles,
  );
  return {
    code: `${wrapper[0]}${isTypeScript && options.isStripped !== true ? stripTypes(parsed.sourceFile) : source}${wrapper[1]}`,
    sourceFile: parsed.sourceFile,
    isRespelled: parsed.isRespelled,
  };
};

interface ParsedNames {
  paths: Map<string, string>;
  wrapped: Map<string, number>;
}

const record = (
  sourceFile: ts.SourceFile,
  path: string,
  names: ParsedNames,
  wrapper?: readonly string[],
) => {
  names.paths.set(sourceFile.fileName, path);
  if (wrapper !== undefined) names.wrapped.set(sourceFile.fileName, wrapper[0].length);
  return sourceFile;
};

const findLineBrokenLets = (root: ts.Node): number[] => {
  const sourceFile = root.getSourceFile();
  if (!WITH_STATEMENT_CANDIDATE.test(sourceFile.text)) return [];
  const found: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      isVariableStatement(node) &&
      isWithStatement(node.parent) &&
      (node.declarationList.flags & NF.Let) !== 0
    ) {
      const name = node.declarationList.declarations.at(0)?.name;
      if (name !== undefined && !isArrayBindingPattern(name)) {
        const start = node.declarationList.getStart(sourceFile) + "let".length;
        if (sourceFile.text.slice(start, name.getStart(sourceFile)).includes("\n")) {
          found.push(start);
        }
      }
    }
    forEachChild(node, visit);
  };
  visit(root);
  return found;
};

const parse = (
  code: string,
  fileName: string,
  flags: { isModule: boolean },
  isRespelled = false,
): ts.SourceFile => {
  let current = code;
  for (;;) {
    const name = fileName.replace(/\.[cm]?tsx?$/, ".js");
    const options: ts.CreateSourceFileOptions = {
      languageVersion: ts.ScriptTarget.ESNext,
      impliedNodeFormat: flags.isModule ? ts.ModuleKind.ESNext : ts.ModuleKind.CommonJS,
      // The code runs as Node runs it, which reads no JSDoc.
      jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
    };
    const create = (text: string) =>
      ts.createSourceFile(name, text, options, true, ts.ScriptKind.JS);
    const read = (text: string) => {
      if (!isRespelled) return create(text);
      const getRead = (respelled: string) => {
        const created = create(respelled);
        return {
          sourceFile: created,
          errors: getErrors(
            createParseProgram(
              name,
              { isModule: flags.isModule },
              () => created,
            ).getSyntacticDiagnostics(created),
          ),
        };
      };
      const sourceFile = readJavaScript(getRead(text), { isScript: !flags.isModule }, getRead);
      if (sourceFile === undefined) throw new TlaTypeScriptError(`tla-ts can't read ${fileName}`);
      return sourceFile;
    };
    const sourceFile = read(current);
    const lets = findLineBrokenLets(sourceFile);
    if (lets.length > 0) {
      current = lets.reduceRight(
        (text, end) =>
          `${text.slice(0, end)};${text.slice(/[ \t]/.test(text[end]) ? end + 1 : end)}`,
        current,
      );
      continue;
    }
    return !flags.isModule || isExternalModule(sourceFile)
      ? sourceFile
      : read(`${current}\nexport {};\n`);
  }
};

export const getOutcome = <Result>(run: () => Result): { value: Result } | { error: unknown } => {
  try {
    return { value: run() };
  } catch (error) {
    return { error };
  }
};

const hasEarlyError = (
  sourceFile: ts.SourceFile,
  nodeParse: ReturnType<typeof getNodeParses>[number],
) => {
  try {
    rejectEarlyErrors(sourceFile, nodeParse);
    return false;
  } catch (error) {
    if (error instanceof TlaTypeScriptError && / SyntaxError: /.test(error.message)) return true;
    throw error;
  }
};

const isImportCall = (node: ts.Node): node is ts.CallExpression =>
  isCallExpression(node) && node.expression.kind === SK.ImportKeyword;

const getBuiltinModuleIds = (sourceFile: ts.SourceFile) => {
  const ids: string[] = [];
  const isNamingTimer = /\bset(?:Timeout|Immediate)\b/.test(sourceFile.text);
  const visit = (node: ts.Node): void => {
    if (
      isCallExpression(node) &&
      isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "getBuiltinModule" &&
      node.arguments.length > 0 &&
      isStringLiteralLike(node.arguments[0])
    ) {
      ids.push(node.arguments[0].text);
    }
    if (isIdentifier(node) && node.text === "Buffer" && !ids.includes("node:buffer")) {
      ids.push("node:buffer");
    }
    if (
      isIdentifier(node) &&
      node.text === "promisify" &&
      isNamingTimer &&
      !ids.includes("node:timers/promises")
    ) {
      ids.push("node:timers/promises");
    }
    forEachChild(node, visit);
  };
  if (/getBuiltinModule|\bBuffer\b|\bpromisify\b/.test(sourceFile.text)) visit(sourceFile);
  return ids;
};

const EVENT_TARGET_GLOBALS = new Set(["EventTarget", "Event", "CustomEvent"]);

const DOM_EXCEPTION_GLOBALS = new Set(["DOMException", "QuotaExceededError"]);

const createNamingTest = (names: ReadonlySet<string>) => {
  const words = new RegExp(`\\b(?:${[...names].join("|")})\\b`);
  return (sourceFile: ts.SourceFile) => {
    const visit = (node: ts.Node): boolean =>
      (isIdentifier(node) && names.has(node.text)) || (forEachChild(node, visit) ?? false);
    return words.test(sourceFile.text) && visit(sourceFile);
  };
};

const isNamingEventTarget = createNamingTest(EVENT_TARGET_GLOBALS);

const isNamingDomException = createNamingTest(DOM_EXCEPTION_GLOBALS);

const getBuiltinModuleFile = (id: string) =>
  `${id.startsWith("node:") ? id : `node:${id}`}:commonjs`;

const isOnlyImportCalled = (sourceFile: ts.SourceFile, specifier: string) => {
  const isRequested = (node: ts.Node): boolean =>
    ((isImportDeclaration(node) || isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      isStringLiteralLike(node.moduleSpecifier) &&
      node.moduleSpecifier.text === specifier) ||
    (isCallExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === "require" &&
      node.arguments.some(
        (argument) => isStringLiteralLike(argument) && argument.text === specifier,
      )) ||
    (forEachChild(node, isRequested) ?? false);
  return !isRequested(sourceFile);
};

interface Linking {
  failure: ResolutionFailure | "linked" | "unknown";
  loaded: readonly ProgramFile[];
}

const getLinking = (
  files: readonly ProgramFile[],
  system: ProgramSystem,
  realm: HostRealm,
): Linking => {
  const loaded: ProgramFile[] = [];
  if (files.every((file) => (file.failures?.size ?? 0) === 0 && file.warning === undefined)) {
    return { failure: "linked", loaded };
  }
  const visited = new Set<number>();
  const visit = (number: number): ResolutionFailure | "linked" | "unknown" => {
    const file = files[number - 1];
    visited.add(number);
    loaded.push(file);
    if (/\/node_modules\/.*\.[cm]?ts$|\.[jt]sx$/.test(file.path)) return "unknown";
    if (file.warning?.kind === "commonjs") return "unknown";
    if (file.kind !== "module") return "linked";
    if (file.ensureSourceFile !== undefined) {
      file.sourceFile = file.ensureSourceFile();
      file.ensureSourceFile = undefined;
    }
    const statements = file.sourceFile.statements.filter(
      (statement) => isImportDeclaration(statement) || isExportDeclaration(statement),
    );
    for (const statement of statements) {
      const specifier =
        statement.moduleSpecifier !== undefined && isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : undefined;
      if (specifier === undefined) continue;
      const failure = file.failures?.get(specifier);
      if (failure !== undefined) return failure;
      if (isImportDeclaration(statement) && statement.importClause?.phaseModifier !== undefined) {
        return "unknown";
      }
      const target = file.targets.get(specifier) ?? 0;
      if (target === 0 && isBuiltinModule(realm, specifier)) continue;
      const child: ProgramFile | undefined = files[target - 1];
      const elements = statement.attributes?.elements ?? [];
      const isJsonType =
        elements.length === 1 &&
        elements[0].name.text === "type" &&
        isStringLiteral(elements[0].value) &&
        elements[0].value.text === "json";
      if (
        child?.isRejected === true &&
        child.kind === "module" &&
        elements.length === 0 &&
        /\.m?js$/.test(child.path) &&
        !isTypelessModule(child.path, system)
      ) {
        const error = getModuleSyntaxError(child.path, system.readFile(child.path) ?? "");
        return error?.arrow === undefined
          ? "unknown"
          : {
              name: "SyntaxError",
              code: "",
              message: error.message,
              url: undefined,
              stderr: `${process.getBuiltinModule("node:url").pathToFileURL(child.path).href}:${error.line}\n${error.arrow}\n\nSyntaxError: ${error.message}`,
            };
      }
      if (
        child === undefined ||
        child.isRejected === true ||
        (child.kind === "json") !== isJsonType ||
        (elements.length > 0 && !isJsonType) ||
        (child.kind === "json" && child.json === undefined)
      ) {
        return "unknown";
      }
      const found = visited.has(target) ? "linked" : visit(target);
      if (found !== "linked") return found;
    }
    return "linked";
  };
  return { failure: visit(1), loaded };
};

// Node warns once per package.json where it first loads one of its modules, not where a sync link fails.
const getTypelessModules = (linking: Linking, isLinkedSync: boolean) => {
  const placed = new Map<string, TypelessModule>();
  const isPlaced =
    linking.failure === "linked" ||
    (!isLinkedSync && typeof linking.failure === "object" && linking.failure.stderr !== undefined);
  for (const file of isPlaced ? linking.loaded : []) {
    if (file.warning?.kind === "typeless" && !placed.has(file.warning.manifest)) {
      placed.set(file.warning.manifest, { path: file.path, manifest: file.warning.manifest });
    }
  }
  return placed;
};

interface SpecifierEntry {
  specifier: string;
  literal: ts.StringLiteralLike;
  requireCall: ts.CallExpression | undefined;
}

const SPECIFIER_CALL_PATTERN =
  /\b(?:require|import)\b|\\u(?:\{[0-9a-fA-F]+\}|[0-9a-fA-F]{4})[A-Za-z0-9_$\\]*\s*\(/g;
const IMPORT_WORD_PATTERN = /\bimport\b/g;

const findMatchPositions = (text: string, pattern: RegExp): number[] => {
  pattern.lastIndex = 0;
  const positions: number[] = [];
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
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

const collectSpecifierEntries = (
  sourceFile: ts.SourceFile,
  kind: ProgramFile["kind"],
): { map: Map<string, ts.StringLiteralLike>; entries: SpecifierEntry[] } => {
  const map = new Map<string, ts.StringLiteralLike>();
  const entries: SpecifierEntry[] = [];
  const text = sourceFile.text;
  const hasImportText = text.includes("import");
  if (kind === "module") {
    if (!hasImportText && !text.includes("export")) return { map, entries };
    if (!/\bimport\s*\(/.test(text)) {
      const statements = sourceFile.statements;
      for (let index = 0; index < statements.length; index++) {
        const statement = statements[index];
        if (isImportDeclaration(statement) || isExportDeclaration(statement)) {
          const literal = statement.moduleSpecifier;
          if (literal !== undefined && isStringLiteralLike(literal)) {
            map.set(literal.text, literal);
            entries.push({ specifier: literal.text, literal, requireCall: undefined });
          }
        }
      }
      return { map, entries };
    }
  } else if (kind === "commonjs") {
    if (!text.includes("require") && !hasImportText && !text.includes("\\u")) {
      return { map, entries };
    }
  } else if (!hasImportText) {
    return { map, entries };
  }
  const isModuleKind = kind === "module";
  const isCommonJsKind = kind === "commonjs";
  const callPositions = findMatchPositions(
    text,
    isCommonJsKind ? SPECIFIER_CALL_PATTERN : IMPORT_WORD_PATTERN,
  );
  const visit = (node: ts.Node): void => {
    const nodeKind = node.kind;
    if (nodeKind <= SK.LastToken) return;
    if (node.pos >= 0 && !hasPositionInRange(callPositions, node.pos, node.end)) return;
    let literal: ts.Expression | undefined;
    let requireCall: ts.CallExpression | undefined;
    if (isCallExpression(node)) {
      if (hasImportText && node.expression.kind === SK.ImportKeyword) {
        literal = node.arguments[0];
      } else if (
        isCommonJsKind &&
        node.arguments.length === 1 &&
        isIdentifier(node.expression) &&
        node.expression.text === "require"
      ) {
        literal = node.arguments[0];
        requireCall = node;
      }
    }
    if (literal !== undefined && isStringLiteralLike(literal)) {
      map.set(literal.text, literal);
      entries.push({ specifier: literal.text, literal, requireCall });
    }
    forEachChild(node, visit);
  };
  if (isModuleKind) {
    const statements = sourceFile.statements;
    for (let index = 0; index < statements.length; index++) {
      const statement = statements[index];
      if (isImportDeclaration(statement) || isExportDeclaration(statement)) {
        const literal = statement.moduleSpecifier;
        if (literal !== undefined && isStringLiteralLike(literal)) {
          map.set(literal.text, literal);
          entries.push({ specifier: literal.text, literal, requireCall: undefined });
        }
      } else if (callPositions.length > 0) {
        visit(statement);
      }
    }
  } else if (callPositions.length > 0) {
    visit(sourceFile);
  }
  return { map, entries };
};

const getSpecifiers = (
  sourceFile: ts.SourceFile,
  kind: ProgramFile["kind"],
  isSkipped = (_call: ts.CallExpression) => false,
) => {
  const collected = collectSpecifierEntries(sourceFile, kind);
  const specifiers = new Map<string, ts.StringLiteralLike>();
  const entries = collected.entries;
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.requireCall !== undefined && isSkipped(entry.requireCall)) continue;
    specifiers.set(entry.specifier, entry.literal);
  }
  return specifiers;
};

const isConditional = (node: ts.Node) =>
  isFunctionLike(node) ||
  isClassLike(node) ||
  isIfStatement(node) ||
  isConditionalExpression(node) ||
  isSwitchStatement(node) ||
  isIterationStatement(node, false) ||
  isTryStatement(node) ||
  isOptionalChain(node) ||
  (isBinaryExpression(node) &&
    [
      SK.AmpersandAmpersandToken,
      SK.BarBarToken,
      SK.QuestionQuestionToken,
      SK.AmpersandAmpersandEqualsToken,
      SK.BarBarEqualsToken,
      SK.QuestionQuestionEqualsToken,
    ].includes(node.operatorToken.kind));

// The function that Node wraps a CommonJS module's code in, as its loader writes it.
const WRAPPER = ["(function (exports, require, module, __filename, __dirname) { ", "\n});"];

const STRICT_WRAPPER = ['"use strict"; ', ""];

const atSourceLocations = <Result>(
  fileName: string,
  system: ProgramSystem,
  compile: (names: ParsedNames) => Result,
): Result => {
  const names: ParsedNames = { paths: new Map(), wrapped: new Map() };
  try {
    return compile(names);
  } catch (error) {
    const found =
      error instanceof TlaTypeScriptError &&
      !(error instanceof TlaStrippingError) &&
      !(error instanceof TlaLinkError)
        ? /^(.+?):(\d+):(\d+) ([^]*)$/.exec(error.message)
        : null;
    if (found === null) throw error;
    const path = names.paths.get(found[1]) ?? found[1];
    const isEntry = system.fileExists(fileName) && path === system.resolvePath(fileName);
    // A place in the wrapper, as the start of a line that V8 names alone, is the line's start.
    const column =
      Number(found[2]) === 1
        ? Math.max(1, Number(found[3]) - (names.wrapped.get(found[1]) ?? 0))
        : Number(found[3]);
    throw new TlaTypeScriptError(`${isEntry ? fileName : path}:${found[2]}:${column} ${found[4]}`);
  }
};

// Whether JSON.parse reads a text, as Node's does where it loads a JSON file.
const isJson = (text: string) => {
  try {
    JSON.parse(text);
    return true;
  } catch (error) {
    if (!isErrorNamed(error, "SyntaxError")) throw error;
    return false;
  }
};

const getWrapperNames = (names: ReadonlySet<string>) => [
  ...names,
  ...["default", "module.exports"].filter((name) => !names.has(name)),
];

const LIST_FORMAT = new Intl.ListFormat("en");

const PROCESS_EXPORTS = [
  "arch",
  "argv",
  "cwd",
  "env",
  "execPath",
  "exitCode",
  "getBuiltinModule",
  "hrtime",
  "platform",
  "stderr",
  "stdin",
  "stdout",
  "version",
  "versions",
];

const CHARACTER_CODES = new Map([
  ["CHAR_UPPERCASE_A", 65],
  ["CHAR_LOWERCASE_A", 97],
  ["CHAR_UPPERCASE_Z", 90],
  ["CHAR_LOWERCASE_Z", 122],
  ["CHAR_DOT", 46],
  ["CHAR_FORWARD_SLASH", 47],
  ["CHAR_BACKWARD_SLASH", 92],
  ["CHAR_COLON", 58],
  ["CHAR_QUESTION_MARK", 63],
]);

const PRIMORDIAL_OWNERS = [
  "AggregateError",
  "Array",
  "ArrayBuffer",
  "BigInt",
  "BigInt64Array",
  "BigUint64Array",
  "Boolean",
  "DataView",
  "Date",
  "Error",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "Function",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "JSON",
  "Map",
  "Math",
  "Number",
  "Object",
  "Promise",
  "RangeError",
  "Reflect",
  "RegExp",
  "Set",
  "String",
  "Symbol",
  "TypeError",
  "TypedArray",
  "URIError",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "WeakMap",
  "WeakSet",
  "decodeURIComponent",
  "encodeURIComponent",
];

const getPrimordialOwner = (owner: string) =>
  owner === "TypedArray" ? "Reflect.getPrototypeOf(Uint8Array)" : owner;

const getDestructured = (source: string, from: string) =>
  [
    ...(new RegExp(`const \\{([^}]*)\\} = ${from};`).exec(source)?.[1] ?? "").matchAll(
      /(?<!: )\b\w+/g,
    ),
  ].map((match) => match[0]);

const VARARGS_METHODS = new Set([
  "ArrayOf",
  "ArrayPrototypePush",
  "ArrayPrototypeUnshift",
  "MathHypot",
  "MathMax",
  "MathMin",
  "StringFromCharCode",
  "StringFromCodePoint",
  "StringPrototypeConcat",
  "TypedArrayOf",
]);

// Node's primordials: a global, a prototype, an uncurried method of a prototype, or a static member, bound for Promise.
const getPrimordial = (name: string) => {
  if (name === "AsyncIteratorPrototype") {
    return `${name}: Reflect.getPrototypeOf(Reflect.getPrototypeOf(async function* () {}).prototype)`;
  }
  if (name === "IteratorPrototype") {
    return `${name}: Reflect.getPrototypeOf(Reflect.getPrototypeOf([][Symbol.iterator]()))`;
  }
  if (name === "ErrorCaptureStackTrace") return `${name}: leave`;
  const iterated = /^(Map|Set)IteratorPrototypeNext$/.exec(name);
  if (iterated !== null) {
    return `${name}: uncurryThis(Reflect.getPrototypeOf(new ${iterated[1]}()[Symbol.iterator]()).next)`;
  }
  const isApplied = name.endsWith("Apply") && VARARGS_METHODS.has(name.slice(0, -"Apply".length));
  const base = isApplied ? name.slice(0, -"Apply".length) : name;
  const owner = PRIMORDIAL_OWNERS.reduce<string | undefined>(
    (longest, inner) =>
      base.startsWith(inner) && inner.length > (longest?.length ?? 0) ? inner : longest,
    undefined,
  );
  if (owner === undefined) return undefined;
  const expression = getPrimordialOwner(owner);
  if (base === owner) return `${name}: ${expression}`;
  if (base === `${owner}Prototype`) return `${name}: ${expression}.prototype`;
  const isPrototype = base.startsWith(`${owner}Prototype`);
  const member = base.slice(owner.length + (isPrototype ? "Prototype".length : 0));
  const key = /^[A-Z_]+$/.test(member) ? member : member.charAt(0).toLowerCase() + member.slice(1);
  const holder: unknown =
    owner === "TypedArray" ? Reflect.getPrototypeOf(Uint8Array) : Reflect.get(globalThis, owner);
  const prototype: unknown = Reflect.get(Object(holder), "prototype");
  const symbolKey = key.startsWith("symbol") ? key.charAt(6).toLowerCase() + key.slice(7) : "";
  const symbol: unknown = Reflect.get(Symbol, symbolKey);
  if (
    isPrototype &&
    typeof symbol === "symbol" &&
    typeof Reflect.get(Object(prototype), symbol) === "function"
  ) {
    return `${name}: uncurryThis(${expression}.prototype[Symbol.${symbolKey}])`;
  }
  const accessed = isPrototype && member.startsWith("Get") ? member.slice(3) : "";
  const accessedKey = accessed.startsWith("Symbol")
    ? accessed.charAt(6).toLowerCase() + accessed.slice(7)
    : accessed.charAt(0).toLowerCase() + accessed.slice(1);
  const accessedSymbol: unknown = accessed.startsWith("Symbol")
    ? Reflect.get(Symbol, accessedKey)
    : undefined;
  const getter =
    accessed === ""
      ? undefined
      : Reflect.getOwnPropertyDescriptor(
          Object(prototype),
          typeof accessedSymbol === "symbol" ? accessedSymbol : accessedKey,
        )?.get;
  if (getter !== undefined) {
    return `${name}: uncurryThis(Reflect.getOwnPropertyDescriptor(${expression}.prototype, ${typeof accessedSymbol === "symbol" ? `Symbol.${accessedKey}` : JSON.stringify(accessedKey)}).get)`;
  }
  const value: unknown = Reflect.get(Object(isPrototype ? prototype : holder), key);
  const method = `${expression}${isPrototype ? ".prototype" : ""}.${key}`;
  if (isApplied) {
    return typeof value === "function"
      ? `${name}: Function.prototype.apply.bind(${method})`
      : undefined;
  }
  if (isPrototype) {
    return typeof value === "function" ? `${name}: uncurryThis(${method})` : undefined;
  }
  if (typeof value === "function") {
    return owner === "Promise"
      ? `${name}: ${owner}.${key}.bind(${owner})`
      : `${name}: ${expression}.${key}`;
  }
  return typeof value === "number" || typeof value === "symbol"
    ? `${name}: ${expression}.${key}`
    : undefined;
};

const readNodeSource = (id: string, system: ProgramSystem) => {
  const binding: unknown = system.isHost ? Reflect.get(process, "binding") : undefined;
  const source: unknown =
    typeof binding === "function"
      ? Reflect.get(Object(Reflect.apply(binding, process, ["natives"])), id)
      : undefined;
  return typeof source === "string" ? source : undefined;
};

const getNodeSource = (id: string, system: ProgramSystem) =>
  !system.isHost || process.platform === "win32" ? undefined : readNodeSource(id, system);

const VALIDATORS = `{
    validateBoolean: (value) => { if (typeof value !== "boolean") stop(); },
    validateFunction: (value) => { if (typeof value !== "function") stop(); },
    validateString: (value) => { if (typeof value !== "string") stop(); },
    kValidateObjectAllowObjects: 6,
    validateObject: (value, name, options = 0) => {
      if (options === 0 ? value === null || typeof value !== "object" || Array.isArray(value)
          : ((options & 1) === 0 && value === null) || ((options & 2) === 0 && Array.isArray(value)) ||
            (typeof value !== "object" && ((options & 4) === 0 || typeof value !== "function"))) stop();
    },
    validateNumber: (value, name, min = undefined, max) => {
      if (typeof value !== "number") stop();
      if ((min != null && value < min) || (max != null && value > max) || ((min != null || max != null) && Number.isNaN(value))) stop();
    },
    validateInteger: (value, name, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) => {
      if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) stop();
    },
    validateAbortSignal: (signal) => {
      if (signal !== undefined && (signal === null || typeof signal !== "object" || !("aborted" in signal))) stop();
    },
  }`;

// Node's own lib/<id>.js, which runs on the primordials and the internal modules it requires.
const getLibraryFacade = (id: string, source: string, internal: string) => {
  const primordials = getDestructured(source, "primordials").map(getPrimordial);
  if (primordials.some((primordial) => primordial === undefined)) return undefined;
  const names = Object.keys(Object(process.getBuiltinModule(`node:${id}`)));
  return {
    kind: "commonjs" as const,
    names,
    isComplete: true,
    text: `"use strict";
const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
function leave() { process.getBuiltinModule("tla-ts:leave"); }
const primordials = { ${primordials.join(", ")} };
const internal = {
${internal}
};
module.exports = ((require, module) => {
${source}
return module.exports;
})((name) => (Object.hasOwn(internal, name) ? internal[name] : leave()), { exports: {} });
0 && (${names.map((name) => `exports.${name} = 0`).join(", ")});
`,
  };
};

const getPathFacade = (system: ProgramSystem) => {
  const source = getNodeSource("path", system);
  if (source === undefined) return undefined;
  const constants = getDestructured(source, "require\\('internal/constants'\\)");
  const requires = [...source.matchAll(/require\('([^']+)'\)/g)].map((match) => match[1]);
  if (
    constants.some((name) => !CHARACTER_CODES.has(name)) ||
    requires.some(
      (name) =>
        ![
          "internal/constants",
          "internal/errors",
          "internal/validators",
          "internal/util",
          "internal/fs/glob",
        ].includes(name),
    )
  ) {
    return undefined;
  }
  return getLibraryFacade(
    "path",
    source,
    `  "internal/constants": { ${constants.map((name) => `${name}: ${CHARACTER_CODES.get(name)}`).join(", ")} },
  "internal/errors": { codes: { ERR_INVALID_ARG_TYPE: stop } },
  "internal/validators": ${VALIDATORS},
  "internal/util": { isWindows: false, getLazy: () => stop },`,
  );
};

const PACKAGED_PUNYCODE = "node:internal/packaged_punycode";

const getPunycodeFacade = (system: ProgramSystem) => {
  const source = getNodeSource("punycode", system);
  return source === undefined
    ? undefined
    : getLibraryFacade(
        "punycode",
        `const internalBinding = () => ({ isInsideNodeModules: () => true });\n${source}`,
        "",
      );
};

const EVENT_TARGET_MODULE = "node:internal/event_target";

const DOM_EXCEPTION_MODULE = "node:internal/per_context/domexception";

const URL_MODULE = "node:internal/url:commonjs";

const ENCODING_MODULE = "node:internal/encoding:commonjs";

const GLOBAL_MODULES = new Map([
  [EVENT_TARGET_MODULE, { names: [...EVENT_TARGET_GLOBALS], isAccessor: false }],
  [DOM_EXCEPTION_MODULE, { names: [...DOM_EXCEPTION_GLOBALS], isAccessor: false }],
  ["node:buffer:commonjs", { names: ["Buffer"], isAccessor: true }],
  [URL_MODULE, { names: ["URL", "URLSearchParams"], isAccessor: false }],
  [ENCODING_MODULE, { names: ["TextDecoder"], isAccessor: false }],
]);

const EVENT_TARGET_ID = "tla-ts:event_target";

const EVENTS_INTERNALS = `  "internal/util": {
    kEmptyObject: Object.freeze({ __proto__: null }),
    spliceOne: (list, index) => {
      for (; index + 1 < list.length; index++) list[index] = list[index + 1];
      list.pop();
    },
  },
  "internal/util/inspect": { inspect: stop, identicalSequenceRange: stop },
  "internal/errors": {
    AbortError: leave,
    codes: { ERR_INVALID_ARG_TYPE: stop, ERR_UNHANDLED_ERROR: stop },
    genericNodeError: stop,
    kEnhanceStackBeforeInspector: Symbol("kEnhanceStackBeforeInspector"),
  },
  "internal/validators": ${VALIDATORS},
  "internal/events/abort_listener": { addAbortListener: leave },
  get "internal/event_target"() {
    return process.getBuiltinModule(${JSON.stringify(EVENT_TARGET_ID)}) ?? {
      isEventTarget: (obj) => obj?.constructor?.[Symbol.for("nodejs.event_target")],
      kEvents: Symbol("kEvents"),
      kResistStopPropagation: Symbol("kResistStopPropagation"),
    };
  },
  async_hooks: {
    AsyncResource: class AsyncResource {
      constructor() {
        leave();
      }
    },
  },`;

const EVENTS_REQUIRES = [
  "internal/util",
  "internal/util/inspect",
  "internal/errors",
  "internal/validators",
  "internal/events/abort_listener",
  "internal/event_target",
  "internal/fixed_queue",
  "internal/events/symbols",
  "async_hooks",
];

const getEventsFacade = (system: ProgramSystem) => {
  const source = getNodeSource("events", system);
  return source === undefined ||
    [...source.matchAll(/require\('([^']+)'\)/g)].some(
      (match) => !EVENTS_REQUIRES.includes(match[1]),
    )
    ? undefined
    : getLibraryFacade("events", source, EVENTS_INTERNALS);
};

const EVENT_TARGET_REQUIRES = [
  "internal/errors",
  "internal/validators",
  "internal/util",
  "util",
  "internal/webidl",
  "events",
  "internal/perf/utils",
];

const SAFE_CLASS = /^primordials\.(Safe\w+) = makeSafe\([\s\S]*?\n\);$/gm;

const getSafeClasses = (names: readonly string[], system: ProgramSystem) => {
  const primordialsSource = readNodeSource("internal/per_context/primordials", system) ?? "";
  const safe = [...primordialsSource.matchAll(SAFE_CLASS)].filter((match) =>
    names.includes(match[1]),
  );
  const makeSafe = [
    /\nconst createSafeIterator = [\s\S]*?\n\};\n/.exec(primordialsSource)?.[0],
    /\nconst copyProps = [\s\S]*?\n\};\n/.exec(primordialsSource)?.[0],
    /\nconst makeSafe = [\s\S]*?\n\};\n/.exec(primordialsSource)?.[0],
  ];
  const code = makeSafe.join("") + safe.map((match) => `${match[0]}\n`).join("");
  const used = [
    ...new Set(code.match(/\b(?:Array|Function|Object|Reflect|Symbol)[A-Z]\w*/g) ?? []),
  ];
  const primordials = [
    ...new Set([
      ...names.filter((name) => !name.startsWith("Safe")),
      ...used,
      ...(code.match(/\b(?:Map|Set)IteratorPrototypeNext\b/g) ?? []),
    ]),
  ].map(getPrimordial);
  return safe.length !== names.filter((name) => name.startsWith("Safe")).length ||
    makeSafe.some((part) => part === undefined) ||
    primordials.some((primordial) => primordial === undefined)
    ? undefined
    : { code, used, primordials };
};

const getEventTargetFacade = (system: ProgramSystem) => {
  const source = getNodeSource("internal/event_target", system);
  if (
    source === undefined ||
    [...source.matchAll(/require\('([^']+)'\)/g)].some(
      (match) => !EVENT_TARGET_REQUIRES.includes(match[1]),
    ) ||
    getEventsFacade(system) === undefined
  ) {
    return undefined;
  }
  const safe = getSafeClasses(getDestructured(source, "primordials"), system);
  if (safe === undefined) return undefined;
  return {
    kind: "commonjs" as const,
    text: `"use strict";
const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const primordials = { ${safe.primordials.join(", ")} };
const { ${safe.used.join(", ")} } = primordials;
${safe.code}const hostPerformance = performance;
const hostNow = hostPerformance.now;
const internal = {
  "internal/errors": {
    codes: {
${["ERR_EVENT_RECURSION", "ERR_INVALID_ARG_TYPE", "ERR_INVALID_THIS", "ERR_MISSING_ARGS"]
  .map(
    (errorCode) => `      ${errorCode}: function () { unmodeled("${errorCode}"); },
`,
  )
  .join("")}    },
  },
  "internal/validators": ${VALIDATORS},
  "internal/util": {
    customInspectSymbol: primordials.SymbolFor("nodejs.util.inspect.custom"),
    kEmptyObject: primordials.ObjectFreeze({ __proto__: null }),
    kEnumerableProperty: primordials.ObjectFreeze({ __proto__: null, enumerable: true }),
  },
  util: { inspect: function () { unmodeled("util.inspect"); } },
  "internal/webidl": {
    converters: {
      DOMString: (value) => (typeof value === "symbol" ? unmodeled("ERR_INVALID_ARG_TYPE") : primordials.String(value)),
    },
  },
  events: require("node:events"),
  "internal/perf/utils": { now: () => primordials.ReflectApply(hostNow, hostPerformance, []) },
};
module.exports = ((require, module, process) => {
${source}
return module.exports;
})((name) => internal[name], { exports: {} }, {
  nextTick: () => process.getBuiltinModule("tla-ts:listener"),
  emitWarning: () => process.getBuiltinModule("tla-ts:host:process.emitWarning"),
});
`,
  };
};

const getDomExceptionFacade = (system: ProgramSystem) => {
  const source = getNodeSource("internal/per_context/domexception", system);
  const safe =
    source === undefined
      ? undefined
      : getSafeClasses(getDestructured(source, "primordials"), system);
  if (source === undefined || safe === undefined) return undefined;
  return {
    kind: "commonjs" as const,
    text: `"use strict";
const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
const primordials = { ${safe.primordials.join(", ")} };
const { ${safe.used.join(", ")} } = primordials;
${safe.code}((exports, primordials, privateSymbols, perIsolateSymbols) => {
${source}
})(exports, primordials, {
  transfer_mode_private_symbol: Symbol("node:transfer_mode_private_symbol"),
}, {
  messaging_clone_symbol: Symbol("messaging_clone_symbol"),
  messaging_deserialize_symbol: Symbol("messaging_deserialize_symbol"),
});
`,
  };
};

const GLOBAL_LIBRARIES = [
  { path: EVENT_TARGET_MODULE, field: "isNamingEventTarget", getFacade: getEventTargetFacade },
  { path: DOM_EXCEPTION_MODULE, field: "isNamingDomException", getFacade: getDomExceptionFacade },
] as const;

const DIAGNOSTICS_CHANNEL_REQUIRES = [
  "internal/errors",
  "internal/validators",
  "internal/util",
  "internal/util/types",
];

// The channel map's registry registers nothing: Node's callback only drops a collected channel's entry, which no program can observe.
const getDiagnosticsChannelFacade = (system: ProgramSystem) => {
  const source = getNodeSource("diagnostics_channel", system);
  const weakReference = /\nclass WeakReference \{\n[\s\S]*?\n\}\n/.exec(
    getNodeSource("internal/util", system) ?? "",
  )?.[0];
  if (
    source === undefined ||
    weakReference === undefined ||
    [...source.matchAll(/require\('([^']+)'\)/g)].some(
      (match) => !DIAGNOSTICS_CHANNEL_REQUIRES.includes(match[1]),
    ) ||
    [...source.matchAll(/internalBinding\('([^']+)'\)/g)].some(
      (match) => match[1] !== "errors" && match[1] !== "diagnostics_channel",
    )
  ) {
    return undefined;
  }
  const safe = getSafeClasses(
    [
      ...getDestructured(source, "primordials").filter(
        (name) => name !== "SafeFinalizationRegistry",
      ),
      "SafeWeakRef",
    ],
    system,
  );
  if (safe === undefined) return undefined;
  return {
    kind: "commonjs" as const,
    names: Object.keys(Object(process.getBuiltinModule("node:diagnostics_channel"))),
    isComplete: true,
    text: `"use strict";
const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const primordials = { ${safe.primordials.join(", ")} };
const { ${safe.used.join(", ")} } = primordials;
${safe.code}primordials.SafeFinalizationRegistry = class SafeFinalizationRegistry {
  register() {}
};
const { SafeWeakRef } = primordials;
${weakReference}const internal = {
  "internal/errors": {
    aggregateTwoErrors: function () { unmodeled("aggregateTwoErrors"); },
    codes: { ERR_INVALID_ARG_TYPE: function () { unmodeled("ERR_INVALID_ARG_TYPE"); } },
  },
  "internal/validators": ${VALIDATORS},
  "internal/util": { WeakReference, kEmptyObject: primordials.ObjectFreeze({ __proto__: null }) },
  "internal/util/types": { isPromise: function () { unmodeled("util.types.isPromise"); } },
};
const bindings = {
  errors: {
    triggerUncaughtException: (error) => {
      throw error;
    },
  },
  diagnostics_channel: {
    subscribers: [],
    linkNativeChannel: () => {},
    notifyChannelActive: () => {},
    notifyChannelInactive: () => {},
  },
};
module.exports = ((require, module, internalBinding) => {
${source}
return module.exports;
})((name) => internal[name], { exports: {} }, (name) => bindings[name]);
`,
  };
};

// The module that stands for a built-in module of Node that a program loads, by the module's name.
export const PROXY_TRAPS = [
  "apply",
  "construct",
  "defineProperty",
  "deleteProperty",
  "get",
  "getOwnPropertyDescriptor",
  "getPrototypeOf",
  "has",
  "isExtensible",
  "ownKeys",
  "preventExtensions",
  "set",
  "setPrototypeOf",
];

const PLAIN_READS = new Set(["get", "getPrototypeOf", "has", "ownKeys"]);

const getNamesReader = (id: string, host: object, unread: readonly string[]) => {
  const entries = Object.entries(Object.getOwnPropertyDescriptors(host));
  const accessors = entries.filter((entry) => entry[1].get !== undefined);
  const locked = entries.filter(
    (entry) => entry[1].get === undefined && !(entry[1].writable && entry[1].configurable),
  );
  return `${locked.map((entry) => `Object.defineProperty(values, "${entry[0]}", { value: values.${entry[0]}, writable: ${entry[1].writable}, configurable: ${entry[1].configurable} });\n`).join("")}const accessors = { ${accessors.map((entry) => `${entry[0]}: { get: stub("${id}.${entry[0]}", function () {}), set: ${entry[1].set === undefined ? "undefined" : `stub("${id}.${entry[0]}", function () {})`}, enumerable: true, configurable: true }`).join(", ")} };
const getDescriptor = (_target, key) => {
  if (Object.hasOwn(accessors, key)) return accessors[key];
${unread.length === 0 ? "" : `  ${getUnreadDescriptor(id, unread)}\n`}  const descriptor = Object.getOwnPropertyDescriptor(values, key);
  return descriptor === undefined || "value" in descriptor
    ? descriptor
    : { value: values[key], writable: true, enumerable: true, configurable: true };
};
module.exports = new Proxy(values, { getOwnPropertyDescriptor: getDescriptor, ${PROXY_TRAPS.flatMap((trap) => (PLAIN_READS.has(trap) || trap === "getOwnPropertyDescriptor" ? [] : [`${trap}: stop`])).join(", ")} });`;
};

const THREAD_DEPENDENT_EXPORTS = new Set([
  "isMainThread",
  "isInternalThread",
  "threadId",
  "threadName",
  "parentPort",
  "workerData",
  "resourceLimits",
]);

const isClass = (value: unknown) =>
  typeof value === "function" &&
  typeof Reflect.get(value, "prototype") === "object" &&
  Object.getOwnPropertyNames(Reflect.get(value, "prototype")).length > 1;

const IS_TTY = `isatty: function isatty(fd) {
  if (!(Number.isInteger(fd) && fd >= 0 && fd <= 2147483647)) return false;
  if (fd > 2) process.getBuiltinModule("tla-ts:host:tty.isatty");
  return (fd === 0 ? process.stdin : fd === 1 ? process.stdout : process.stderr).isTTY === true;
}`;

const getReader = (target: string, values: string, stop: string) =>
  `new Proxy(${target}, { ${PROXY_TRAPS.map((trap) => (trap === "get" ? `get: (_target, key) => (Object.hasOwn(${values}, key) ? ${values}[key] : ${stop}())` : `${trap}: ${stop}`)).join(", ")} })`;

const RESPONSE = "http.ServerResponse";

const getFirstKeys = (entries: readonly (readonly [string, unknown])[]) =>
  new Map(entries.toReversed().map((entry) => [entry[1], entry[0]]));

const getResponseMethods = () => {
  const http = process.getBuiltinModule("node:http");
  const methods = Object.entries({
    ...Object.getOwnPropertyDescriptors(http.OutgoingMessage.prototype),
    ...Object.getOwnPropertyDescriptors(http.ServerResponse.prototype),
  }).flatMap((entry): [string, unknown][] =>
    entry[0] !== "constructor" && typeof entry[1].value === "function"
      ? [[entry[0], entry[1].value]]
      : [],
  );
  const firstKeys = getFirstKeys(methods);
  const aliases = methods.filter((method) => firstKeys.get(method[1]) !== method[0]);
  return `const methodNames = ${JSON.stringify([...firstKeys.values()].toReversed())};
const responseMethods = {};
for (let index = 0; index < methodNames.length; index++)
  responseMethods[methodNames[index]] = stub("${RESPONSE}.prototype." + methodNames[index], function () {});
${aliases.map((alias) => `responseMethods.${alias[0]} = responseMethods.${firstKeys.get(alias[1])};\n`).join("")}const stopResponse = () => process.getBuiltinModule("tla-ts:host:${RESPONSE}.prototype");
`;
};

const HTTP_HEADERS_MODULE = "node:internal/http/headers";

const HTTP_HEADERS = new Set([
  "METHODS",
  "STATUS_CODES",
  "isValidHeaderName",
  "isValidHeaderValue",
  "validateHeaderName",
  "validateHeaderValue",
]);

const getHttpHeadersFacade = (system: ProgramSystem) => {
  if (!system.isHost || system.readLibraries?.has("http") !== true) return undefined;
  const http: object = Object(process.getBuiltinModule("node:http"));
  const names = [...HTTP_HEADERS].filter((name) => Reflect.has(http, name));
  const folder =
    getNodeSource("internal/http/outgoing", system) === undefined ? "_http_" : "internal/http/";
  const parts = getNodeParts(
    {
      ids: [],
      errors: [
        "ERR_HTTP_INVALID_HEADER_VALUE",
        "ERR_INVALID_ARG_TYPE",
        "ERR_INVALID_ARG_VALUE",
        "ERR_INVALID_CHAR",
        "ERR_INVALID_HTTP_TOKEN",
      ],
      declarations: {
        "internal/errors": ["hideStackFrames"],
        "internal/util": ["kEmptyObject", "assignFunctionName"],
        "internal/validators": [
          "kValidateObjectNone",
          "kValidateObjectAllowNullable",
          "kValidateObjectAllowArray",
          "kValidateObjectAllowFunction",
          "validateObject",
          "validateOneOf",
        ],
        [`${folder}common`]: [
          "tokenRegExp",
          "validTokenChars",
          "checkIsHttpToken",
          "strictHeaderCharRegex",
          "lenientHeaderCharRegex",
          "checkInvalidHeaderChar",
        ],
        [`${folder}outgoing`]: [
          ...(names.includes("isValidHeaderValue") ? ["kHttpValidationValues"] : []),
          ...names.filter((name) => name.endsWith("HeaderName") || name.endsWith("HeaderValue")),
        ],
      },
      primordials: ["ObjectAssign", "ObjectGetPrototypeOf"],
    },
    system,
  );
  return parts === undefined
    ? undefined
    : {
        kind: "commonjs" as const,
        names,
        isComplete: true,
        text: `${parts.prelude}const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
  ERR_INVALID_ARG_VALUE: { HideStackFramesError: ERR_INVALID_ARG_VALUE },
  ERR_HTTP_INVALID_HEADER_VALUE,
  ERR_INVALID_CHAR,
  ERR_INVALID_HTTP_TOKEN,
} = codes;
const ErrorCaptureStackTrace = Error.captureStackTrace;
const debug = () => {};
const METHODS = ${JSON.stringify(Reflect.get(http, "METHODS"))};
const STATUS_CODES = ${JSON.stringify(Reflect.get(http, "STATUS_CODES"))};
module.exports = { ${names.join(", ")} };
`,
      };
};

const URL_EXPORTS = [
  "URL",
  "URLSearchParams",
  "domainToASCII",
  "domainToUnicode",
  "fileURLToPath",
  "pathToFileURL",
  "urlToHttpOptions",
];

const URL_PARSE_EXPORTS = ["Url", "format", "parse", "resolve", "resolveObject"];

const getUrlFacade = (system: ProgramSystem) => {
  const parseText = system.readLibraries?.get("urlParse");
  const text = parseText ?? system.readLibraries?.get("url");
  return text === undefined || text === ""
    ? undefined
    : {
        kind: "commonjs" as const,
        names: [...URL_EXPORTS, ...(parseText === undefined ? [] : URL_PARSE_EXPORTS)],
        isComplete: true,
        text,
      };
};

const getEncodingFacade = (system: ProgramSystem) => {
  const text = system.readLibraries?.get("encoding");
  return text === undefined || text === ""
    ? undefined
    : { kind: "commonjs" as const, names: ["TextDecoder"], isComplete: true, text };
};

const NEEDED_LIBRARIES = new Map<LearnedLibrary, LearnedLibrary>([
  ["zlib", "stream"],
  ["encoding", "util"],
]);

const getHostFacade = (id: string, stop: "host" | "unmodeled") => (system: ProgramSystem) => {
  if (!system.isHost) return undefined;
  const host: object = Object(process.getBuiltinModule(`node:${id}`));
  const firstKeys = getFirstKeys(Object.entries(host));
  const parent = id.split("/")[0];
  const parentModule: unknown =
    parent === id ? undefined : process.getBuiltinModule(`node:${parent}`);
  const url = id === "url" ? getUrlFacade(system) : undefined;
  const loaded =
    id === "http" && getHttpHeadersFacade(system) !== undefined
      ? { module: HTTP_HEADERS_MODULE, names: HTTP_HEADERS }
      : url !== undefined
        ? { module: "node:internal/url", names: new Set(url.names) }
        : undefined;
  const values = Object.keys(host).map((key) => {
    if (id === "worker_threads" && THREAD_DEPENDENT_EXPORTS.has(key))
      return { key, text: undefined };
    if (id === "tty" && key === "isatty") return { key, text: IS_TTY };
    const value: unknown = Reflect.get(host, key);
    if (loaded?.names.has(key) === true) {
      return { key, text: `get ${key}() { return loaded.${key}; }` };
    }
    const stub = `stub(${JSON.stringify(`${id}.${key}`)}`;
    const isWalked =
      stop === "host" &&
      typeof value === "function" &&
      Reflect.get(value, Symbol.hasInstance) === Function.prototype[Symbol.hasInstance]
        ? ", true"
        : "";
    const isReference =
      typeof value === "function" || (typeof value === "object" && value !== null);
    const firstKey = isReference ? firstKeys.get(value) : key;
    const globalName = `${id}.${key}` === "crypto.webcrypto" ? "crypto" : key;
    if (`${id}.${key}` === RESPONSE) {
      return {
        key,
        text: `${key}: ${stub}, function () {}, ${getReader("{}", "responseMethods", "stopResponse")}${isWalked})`,
      };
    }
    return {
      key,
      text:
        value !== undefined && Reflect.get(globalThis, globalName) === value
          ? `get ${key}() { return nodeGlobals.${globalName}; }`
          : value === host
            ? `get ${key}() { return module.exports; }`
            : value !== undefined && process.getBuiltinModule(`node:${id}/${key}`) === value
              ? `get ${key}() { return require(${JSON.stringify(`node:${id}/${key}`)}); }`
              : firstKey !== key
                ? `get ${key}() { return values.${firstKey}; }`
                : isReference &&
                    parentModule !== undefined &&
                    Reflect.get(Object(parentModule), key) === value
                  ? `get ${key}() { return require("node:${parent}").${key}; }`
                  : isClass(value)
                    ? `${key}: ${stub}, function () {}, ${stub}, {})${isWalked})`
                    : typeof value === "function"
                      ? `${key}: ${stub}, function () {})`
                      : isReference
                        ? `${key}: ${stub}, ${Array.isArray(value) ? "[]" : "{}"})`
                        : value === undefined ||
                            typeof value === "string" ||
                            typeof value === "number" ||
                            typeof value === "boolean"
                          ? `${key}: ${typeof value === "string" ? JSON.stringify(value) : Object.is(value, -0) ? "-0" : String(value)}`
                          : undefined,
    };
  });
  const names = values.flatMap((value) => (value.text === undefined ? [] : [value.key]));
  const unread = values.flatMap((value) => (value.text === undefined ? [value.key] : []));
  const isPlain =
    Object.getPrototypeOf(host) === Object.prototype &&
    Reflect.ownKeys(host).length === values.length;
  return {
    kind: "commonjs" as const,
    names,
    isComplete: names.length === values.length,
    text: `"use strict";
${values.some((value) => value.text?.includes("nodeGlobals.")) ? NODE_GLOBALS : ""}const stub = (name, target, prototype${stop === "host" ? ", isWalked" : ""}) => {
  const stop = () => process.getBuiltinModule("tla-ts:${stop}:" + name);
  return new Proxy(target, { ${PROXY_TRAPS.map((trap) => (trap === "get" ? `get: prototype === undefined ? stop : (_target, key) => (key === "prototype" ? prototype : ${stop === "host" ? "key === Symbol.hasInstance && isWalked ? Function.prototype[Symbol.hasInstance] : " : ""}stop())` : `${trap}: stop`)).join(", ")} });
};
${loaded === undefined ? "" : `const loaded = require(${JSON.stringify(loaded.module)});\n`}${id === "http" ? getResponseMethods() : ""}const stop = () => process.getBuiltinModule(${JSON.stringify(`tla-ts:${stop}:${id}`)});
const values = { ${values.map((value) => value.text ?? getUnreadGetter(id, value.key)).join(", ")} };
${isPlain ? getNamesReader(id, host, unread) : `module.exports = ${getReader(typeof host === "function" ? "function () {}" : "{}", "values", "stop")};`}
`,
  };
};

const BUFFER_REQUIRES = [
  "internal/util",
  "internal/util/types",
  "internal/util/inspect",
  "internal/assert",
  "internal/errors",
  "internal/validators",
  "internal/buffer",
  "internal/v8/startup_snapshot",
  "internal/options",
];

const INTERNAL_BUFFER_REQUIRES = ["internal/errors", "internal/validators", "util/types"];

const BUFFER_FACADE_PRIMORDIALS = [
  "ArrayIsArray",
  "ObjectAssign",
  "ObjectGetPrototypeOf",
  "Symbol",
  "SymbolFor",
  "TypedArrayPrototypeGetSymbolToStringTag",
];

const BUFFER_ERRORS = [
  "ERR_BUFFER_OUT_OF_BOUNDS",
  "ERR_INVALID_ARG_TYPE",
  "ERR_INVALID_ARG_VALUE",
  "ERR_INVALID_BUFFER_SIZE",
  "ERR_MISSING_ARGS",
  "ERR_OUT_OF_RANGE",
  "ERR_UNKNOWN_ENCODING",
];

const BUFFER_INTERNALS = `  "internal/util": {
    customInspectSymbol: SymbolFor("nodejs.util.inspect.custom"),
    lazyDOMException: () => unmodeled("DOMException"),
    normalizeEncoding,
    kIsEncodingSymbol: Symbol("kIsEncodingSymbol"),
    // defineLazyProperties from src/node_util.cc, whose lazy data properties hold what the module gives.
    defineLazyProperties: (target, id, keys, enumerable = true) => {
      for (const key of keys) {
        ObjectDefineProperty(target, key, { __proto__: null, value: internal[id][key], writable: true, enumerable, configurable: true });
      }
    },
    encodingsMap: { __proto__: null, ascii: 0, utf8: 1, base64: 2, utf16le: 3, latin1: 4, hex: 5, buffer: 6, base64url: 7 },
  },
  "internal/util/types": {
    isAnyArrayBuffer: (value) => isArrayBuffer(value) || isSharedArrayBuffer(value),
    isArrayBufferView: ArrayBufferIsView,
    isUint8Array: (value) => TypedArrayPrototypeGetSymbolToStringTag(value) === "Uint8Array",
    isTypedArray: (value) => TypedArrayPrototypeGetSymbolToStringTag(value) !== undefined,
  },
  "util/types": { isArrayBuffer },
  "internal/util/inspect": { inspect: () => unmodeled("util.inspect") },
  "internal/assert": ObjectAssign((value) => { if (!value) stop(); }, { fail: stop }),
  "internal/errors": {
    codes: { ${BUFFER_ERRORS.map((code) => `${code}: function () { stop(); }`).join(", ")} },
    genericNodeError: stop,
  },
  "internal/validators": ObjectAssign(${VALIDATORS}, {
    validateArray: (value, name, minLength = 0) => { if (!ArrayIsArray(value) || value.length < minLength) stop(); },
    validateBuffer: (buffer) => { if (!ArrayBufferIsView(buffer)) stop(); },
  }),
  "internal/v8/startup_snapshot": { namespace: { addDeserializeCallback: leave, isBuildingSnapshot: () => false } },
  "internal/options": { getOptionValue: leave },
  "internal/blob": { Blob: nodeGlobals.Blob, resolveObjectURL: stub("buffer.resolveObjectURL") },
  "internal/file": { File: nodeGlobals.File },`;

// Node's own lib/buffer.js and lib/internal/buffer.js on the buffer binding that buffer-binding.ts ports.
const VIEW_PRIMORDIALS = new Map([
  ["TypedArrayPrototypeGetBuffer", ["typedArray", "buffer"]],
  ["TypedArrayPrototypeGetByteOffset", ["typedArray", "byteOffset"]],
  ["DataViewPrototypeGetBuffer", ["dataView", "buffer"]],
  ["DataViewPrototypeGetByteOffset", ["dataView", "byteOffset"]],
]);

const VIEW_KEYS = new Set(["buffer", "byteOffset"]);

const getLibraryViewReads = (source: string) => {
  const sourceFile = ts.createSourceFile(
    "lib.js",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const reads: ts.PropertyAccessExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (
      isPropertyAccessExpression(node) &&
      VIEW_KEYS.has(node.name.text) &&
      node.questionDotToken === undefined &&
      !isReturnStatement(node.parent)
    ) {
      reads.push(node);
    }
    forEachChild(node, visit);
  };
  visit(sourceFile);
  const render = (start: number, end: number): string => {
    let text = "";
    let cursor = start;
    for (const read of reads) {
      const readStart = read.getStart(sourceFile);
      if (readStart < cursor || read.end > end) continue;
      text += `${source.slice(cursor, readStart)}libViewGet(${render(read.expression.getStart(sourceFile), read.expression.end)}, "${read.name.text}")`;
      cursor = read.end;
    }
    return text + source.slice(cursor, end);
  };
  return render(0, source.length);
};

const getNodePool = (
  isAligned: boolean,
) => `let poolSize, poolOffset, ${isAligned ? "poolBase, " : ""}allocPool, allocBuffer;

function createPool() {
  poolSize = Buffer.poolSize;
  allocBuffer = ${isAligned ? "createUnsafeAlignedBuffer(poolSize, kPoolAlignment)" : "createUnsafeBuffer(poolSize)"};
  allocPool = allocBuffer.buffer;
${isAligned ? "  poolBase = TypedArrayPrototypeGetByteOffset(allocBuffer);\n" : ""}  markAsUntransferable(allocPool);
  poolOffset = 0;
}
createPool();
`;

const BUFFER_BLOCKS = `let isFilling = false;
function createPool(size) {
  if (isFilling) unmodeled("Buffer pool for a Buffer that is made while another one is filled");
  return process.getBuiltinModule("tla-ts:unsafe", size, Buffer, FastBuffer);
}
`;

const NODE_ALIGN = `function alignPool() {
  // Ensure aligned slices
  if (poolOffset & 0x7) {
    poolOffset |= 0x7;
    poolOffset++;
  }
}
`;

const NODE_FILL = "TypedArrayPrototypeSet(b, obj, 0);\n    poolOffset += length;";

const BLOCK_FILL = `isFilling = true;
    try { TypedArrayPrototypeSet(b, obj, 0); } finally { isFilling = false; }
    poolOffset += length;`;

const NODE_LENGTH = `length *= 4; // Max length (4 bytes per character)

  if (length >= maxLength)
    length = ops.byteLength(string); // Actual length`;

const NODE_WRITE =
  /if \(length > \(poolSize - poolOffset\)\)\n    createPool\(\);\n\n  const actual = ops\.write\(allocBuffer, string, poolOffset, length\);\n  const b = new FastBuffer\(allocPool, (?:poolBase \+ )?poolOffset, actual\);/;

const BLOCK_WRITE = `const block = createPool(length);
  let b = new FastBuffer(block, 0, length);
  const actual = ops.write(b, string, 0, length);
  if (actual < length) {
    b = new FastBuffer(createPool(actual), 0, actual);
    TypedArrayPrototypeSet(b, new FastBuffer(block, 0, actual), 0);
  }`;

const NODE_ALIGNMENT = "poolOffset = (poolOffset + alignment - 1) & ~(alignment - 1);\n";

const POOL_VIEW =
  /if \((size|length) > \(poolSize - poolOffset\)\)\n +createPool\(\);\n +const b = new FastBuffer\(allocPool, (?:poolBase \+ )?poolOffset, \1\);/g;

const POOL_ADVANCE = /poolOffset \+= (?:size|length|actual);\n +alignPool\(\);\n/g;

// A program can't read where a Buffer starts in Node's pool, so each one gets its own block and no state holds the pool.
const getPoollessSource = (source: string) => {
  const isAligned = source.includes(NODE_ALIGNMENT);
  const pool = getNodePool(isAligned);
  return [pool, NODE_ALIGN, NODE_FILL, NODE_LENGTH].every((text) => source.includes(text)) &&
    NODE_WRITE.test(source) &&
    source.match(POOL_VIEW)?.length === (isAligned ? 3 : 2) &&
    source.match(POOL_ADVANCE)?.length === (isAligned ? 4 : 3)
    ? source
        .replace(pool, BUFFER_BLOCKS)
        .replace(NODE_ALIGN, "")
        .replace(NODE_FILL, BLOCK_FILL)
        .replace(NODE_LENGTH, "length = ops.byteLength(string);")
        .replace(NODE_WRITE, BLOCK_WRITE)
        .replace(NODE_ALIGNMENT, "")
        .replace(POOL_VIEW, "const b = new FastBuffer(createPool($1), 0, $1);")
        .replace(POOL_ADVANCE, "")
    : source;
};

const NODE_BOUNDS = "buf[offset] === undefined || buf[offset + byteLength] === undefined";

const NODE_BOUND = "if (buf[offset] === undefined)\n    boundsError(offset, buf.length - 1);";

const getUnreadBounds = (source: string) =>
  source
    .replace(
      NODE_BOUNDS,
      () => `isTyped(buf) ? isOutside(buf, offset, offset + byteLength) : ${NODE_BOUNDS}`,
    )
    .replace(
      NODE_BOUND,
      "if (isTyped(buf) ? isOutside(buf, offset, offset) : buf[offset] === undefined)\n    boundsError(offset, buf.length - 1);",
    );

const BUFFER_STUB = {
  kind: "commonjs" as const,
  names: ["Buffer"],
  isComplete: false,
  text: `"use strict";
const stop = () => process.getBuiltinModule("tla-ts:unmodeled:buffer");
const Buffer = new Proxy(function () {}, { ${PROXY_TRAPS.map((trap) => `${trap}: stop`).join(", ")} });
module.exports = new Proxy({}, { ${PROXY_TRAPS.map((trap) => (trap === "get" ? `get: (_target, key) => (key === "Buffer" ? Buffer : stop())` : `${trap}: stop`)).join(", ")} });
`,
};

const LIB_VIEW_GET = `const libViewGet = (value, key) => (ArrayBufferIsView(value) && isPlainBufferClass() ? process.getBuiltinModule("tla-ts:view", value, key) : value[key]);
`;

const getBufferFacade = (system: ProgramSystem) => {
  const source = getNodeSource("buffer", system);
  const internalSource = getNodeSource("internal/buffer", system);
  const utilSource = getNodeSource("internal/util", system) ?? "";
  const normalize = [
    /\nfunction normalizeEncoding\(enc\) \{\n[\s\S]*?\n\}\n/.exec(utilSource)?.[0],
    /\nfunction slowCases\(enc\) \{\n[\s\S]*?\n\}\n/.exec(utilSource)?.[0],
  ];
  const requires = (text: string) =>
    [...text.matchAll(/require\('([^']+)'\)/g)].map((match) => match[1]);
  if (
    !isReferenceNode() ||
    source === undefined ||
    internalSource === undefined ||
    normalize.some((part) => part === undefined) ||
    requires(source).some((name) => !BUFFER_REQUIRES.includes(name)) ||
    requires(internalSource).some((name) => !INTERNAL_BUFFER_REQUIRES.includes(name))
  ) {
    return BUFFER_STUB;
  }
  const names = [
    ...new Set([
      ...getDestructured(source, "primordials"),
      ...getDestructured(internalSource, "primordials"),
      ...BUFFER_BINDING_PRIMORDIALS,
      ...BUFFER_FACADE_PRIMORDIALS,
    ]),
  ];
  const primordials = names.map((name) => {
    const view = VIEW_PRIMORDIALS.get(name);
    return view === undefined
      ? getPrimordial(name)
      : `${name}: (view) => process.getBuiltinModule("tla-ts:view", view, "${view[1]}", "${view[0]}")`;
  });
  if (primordials.some((primordial) => primordial === undefined)) return BUFFER_STUB;
  return {
    kind: "commonjs" as const,
    names: Object.keys(Object(process.getBuiltinModule("node:buffer"))),
    isComplete: true,
    text: `"use strict";
${NODE_GLOBALS}const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
function leave() { process.getBuiltinModule("tla-ts:leave"); }
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const primordials = { ${primordials.join(", ")} };
const { ${names.filter((name) => !Reflect.has(globalThis, name)).join(", ")} } = primordials;
const arrayBufferByteLength = uncurryThis(Reflect.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength").get);
const sharedArrayBufferByteLength = uncurryThis(Reflect.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, "byteLength").get);
const isArrayBuffer = (value) => {
  try {
    arrayBufferByteLength(value);
    return true;
  } catch {
    return false;
  }
};
const isSharedArrayBuffer = (value) => {
  try {
    sharedArrayBufferByteLength(value);
    return true;
  } catch {
    return false;
  }
};
const isPlainBufferClass = () => {
  const { FastBuffer } = internal["internal/buffer"] ?? {};
  return FastBuffer === undefined || ObjectGetPrototypeOf(FastBuffer) === Uint8Array;
};
const isTyped = (buf) => TypedArrayPrototypeGetSymbolToStringTag(buf) !== undefined;
const isOutside = (buf, first, last) => !(first >= 0 && last < TypedArrayPrototypeGetLength(buf) && first % 1 === 0);
${LIB_VIEW_GET}const stub = (name) => new Proxy(function () {}, { ${PROXY_TRAPS.map((trap) => `${trap}: () => unmodeled(name)`).join(", ")} });
${normalize.join("")}const NODE_MINOR = ${process.versions.node.split(".")[1]};
${BUFFER_BINDING}
binding.createUnsafeArrayBuffer = (size) => process.getBuiltinModule("tla-ts:unsafe", size);
binding.arrayBufferAlignedOffset = (buffer, alignment) => process.getBuiltinModule("tla-ts:align", buffer, alignment);
binding.setDetachKey = () => {};
const bindings = {
  buffer: binding,
  util: {
    constants: { ALL_PROPERTIES: 0, ONLY_ENUMERABLE: 2 },
    getOwnNonIndexProperties: leave,
    isInsideNodeModules: leave,
    privateSymbols: { untransferable_object_private_symbol: Symbol("untransferable_object_private_symbol") },
  },
  config: { hasIntl: true },
  icu: { icuErrName: leave, transcode: () => unmodeled("buffer.transcode") },
};
const internalBinding = (name) => bindings[name];
const internal = {
${BUFFER_INTERNALS}
};
const requireInternal = (name) => (Object.hasOwn(internal, name) ? internal[name] : leave());
internal["internal/buffer"] = ((require, module, internalBinding) => {
${getLibraryViewReads(getUnreadBounds(internalSource))}
return module.exports;
})(requireInternal, { exports: {} }, internalBinding);
module.exports = ((require, module, internalBinding) => {
${getLibraryViewReads(getPoollessSource(source))}
return module.exports;
})(requireInternal, { exports: {} }, internalBinding);
module.exports.atob = nodeGlobals.atob;
module.exports.btoa = nodeGlobals.btoa;
`,
  };
};

const UTIL_SOURCES = [
  "internal/util/types",
  "internal/util",
  "internal/util/inspect",
  "internal/streams/utils",
  "internal/tty",
  "internal/util/colors",
  "util",
] as const;

const UTIL_STUBS = [
  {
    id: "internal/abort_controller",
    names: ["transferableAbortSignal", "transferableAbortController", "aborted"],
  },
  { id: "internal/util/comparisons", names: ["isDeepStrictEqual", "isPartialStrictEqual"] },
  { id: "internal/util/diff", names: ["diff"] },
  { id: "internal/util/parse_args/parse_args", names: ["parseArgs"] },
  { id: "internal/util/trace_sigint", names: ["setTraceSigInt"] },
  { id: "internal/mime", names: ["MIMEType", "MIMEParams"] },
];

const DEBUG_MODULE = "internal/util/debuglog";

const DEBUG_DECLARATIONS = [
  "debugImpls",
  "testEnabled",
  "initializeDebugEnv",
  "emitWarningIfNeeded",
  "noop",
  "debuglogImpl",
  "debuglog",
];

const UTIL_REQUIRES = new Set<string>([
  DEBUG_MODULE,
  "internal/assert",
  "internal/bootstrap/realm",
  "internal/buffer",
  "internal/crypto/keys",
  "internal/encoding",
  "internal/errors",
  "internal/options",
  "internal/process/execution",
  "internal/process/warning",
  "internal/source_map/source_map_cache",
  "internal/url",
  "internal/util/debounce",
  "internal/util/throttle",
  "internal/validators",
  "buffer",
  "os",
  "path",
  "vm",
  ...UTIL_SOURCES,
  ...UTIL_STUBS.map((entry) => entry.id),
]);

const UTIL_ERRORS = [
  "ERR_INVALID_ARG_TYPE",
  "ERR_INVALID_ARG_VALUE",
  "ERR_NO_CRYPTO",
  "ERR_NO_TYPESCRIPT",
  "ERR_OUT_OF_RANGE",
  "ERR_UNKNOWN_SIGNAL",
  "ERR_WEBASSEMBLY_NOT_SUPPORTED",
];

const getStreamedSource = (source: string) =>
  source
    .replace("module.exports.refresh();\n", "")
    .replace("let internalTTy;\n", "let internalTTy = require('internal/tty');\n")
    .replace("let utilColors;\n", "let utilColors = require('internal/util/colors');\n")
    .replace("function isNodeStream(obj) {\n", "$&  obj = getStream(obj);\n")
    .replace("shouldColorize(stream) {\n", "$&    stream = getStream(stream);\n");

const UTIL_STUB = `const stub = (name, target) => {
  const stop = () => process.getBuiltinModule("tla-ts:unmodeled:util." + name);
  return new Proxy(target, { ${PROXY_TRAPS.map((trap) => `${trap}: stop`).join(", ")} });
};
`;

const UTIL_KEYS = `"internal/crypto/keys": { isKeyObject: () => false, isCryptoKey: () => false }`;

const UTIL_CRYPTO_KEYS = `get "internal/crypto/keys"() {
    const { get } = primordials.ObjectGetOwnPropertyDescriptor(require("node:crypto").KeyObject.prototype, "type");
    const getType = uncurryThis(get);
    return {
      isKeyObject: (value) => { try { return getType(value) === "secret"; } catch { return false; } },
      isCryptoKey: () => false,
    };
  }`;

const UTIL_URL = `URL: { [Symbol.hasInstance]: () => false },
    isURLInstance: () => false,`;

const UTIL_LOADED_URL = `get URL() { return require("node:internal/url").URL; },
    isURLInstance: (value) => require("node:internal/url").isURLInstance(value),`;

const getUtilInternals = (
  keys: string,
  url: string,
  decoder: string,
) => `  "internal/assert": ObjectAssign((value) => { if (!value) stop(); }, { fail: stop }),
  "internal/bootstrap/realm": { BuiltinModule: { exists: leave } },
  "internal/buffer": { hexSlice },
  ${keys},
  "internal/encoding": {
    ${decoder},
    get TextEncoder() { return process.getBuiltinModule("tla-ts:util").TextEncoder; },
  },
  "internal/errors": {
    ErrnoException: function () { unmodeled("util._errnoException"); },
    ExceptionWithHostPort: function () { unmodeled("util._exceptionWithHostPort"); },
    codes: { ${UTIL_ERRORS.map((code) => `${code}: function () { stop(); }`).join(", ")}, ERR_FALSY_VALUE_REJECTION: { HideStackFramesError: function () { unmodeled("ERR_FALSY_VALUE_REJECTION"); } } },
    isErrorStackTraceLimitWritable: leave,
    isStackOverflowError: () => false,
    overrideStackTrace: undefined,
    uvErrmapGet: () => unmodeled("util.getSystemErrorName"),
  },
  "internal/options": { getOptionValue: leave },
  "internal/source_map/source_map_cache": {},
  "internal/util/debounce": stub("debounce", function () {}),
  "internal/util/throttle": stub("throttle", function () {}),
  "internal/url": {
    ${url}
    pathToFileURL: () => unmodeled("url.pathToFileURL"),
  },
  "internal/validators": ObjectAssign(${VALIDATORS}, {
    kValidateObjectAllowArray: 2,
    validateOneOf: leave,
  }),
  buffer: { Buffer: { from: (text) => fromHex(text), prototype: { hexSlice } } },
${UTIL_STUBS.map((entry) => `  "${entry.id}": { ${entry.names.map((name) => `${name}: stub("${name}", function () {})`).join(", ")} },\n`).join("")}`;

const SAFE_ARRAY_ITERATOR = `const SafeArrayIterator = createSafeIterator(uncurryThis(Array.prototype[Symbol.iterator]), uncurryThis(ObjectGetPrototypeOf([][Symbol.iterator]()).next));`;

// Node's own lib/util.js and the internal modules under it, on the bindings that util-binding.ts ports.
const getUtilFacade = (system: ProgramSystem) => {
  const sources = UTIL_SOURCES.flatMap((id) => {
    const source = readNodeSource(id, system);
    return source === undefined ? [] : [{ id, source }];
  });
  const debugSource = readNodeSource(DEBUG_MODULE, system) ?? "";
  const debugParts = DEBUG_DECLARATIONS.map((name) => getDeclaration(debugSource, name));
  const debugCode = debugParts.join("\n");
  const debugWords = new Set(debugCode.match(/\w+/g));
  const debugPrimordials = [
    "ObjectGetPrototypeOf",
    ...getDestructured(debugSource, "primordials").filter(
      (name) => debugWords.has(name) && !FACADE_PRIMORDIALS.includes(name),
    ),
  ];
  const safe = getSafeClasses(
    [
      ...new Set([
        ...sources.flatMap((entry) => getDestructured(entry.source, "primordials")),
        ...debugPrimordials,
        ...UTIL_BINDING_PRIMORDIALS,
        "ObjectAssign",
      ]),
    ].filter((name) => !["SafeStringIterator", "globalThis", "uncurryThis"].includes(name)),
    system,
  );
  if (
    sources.length !== UTIL_SOURCES.length ||
    debugParts.includes(undefined) ||
    safe === undefined ||
    sources.some((entry) =>
      [...entry.source.matchAll(/require\('([^']+)'\)/g)].some(
        (match) => !UTIL_REQUIRES.has(match[1]),
      ),
    )
  ) {
    return undefined;
  }
  const globals = process
    .getBuiltinModule("node:vm")
    .runInNewContext("Object.getOwnPropertyNames(globalThis).join()");
  return {
    kind: "commonjs" as const,
    names: Object.keys(Object(process.getBuiltinModule("node:util"))),
    isComplete: true,
    text: `"use strict";
const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
function leave() { process.getBuiltinModule("tla-ts:leave"); }
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
${UTIL_STUB}${NODE_GLOBALS}const primordials = { ${safe.primordials.join(", ")} };
const { ${[...new Set([...safe.used, ...debugPrimordials, ...UTIL_BINDING_PRIMORDIALS, "ObjectAssign"])].filter((name) => !Reflect.has(globalThis, name)).join(", ")} } = primordials;
${safe.code}primordials.SafeStringIterator = leave;
primordials.uncurryThis = uncurryThis;
primordials.globalThis = { ${String(globals)
      .split(",")
      .map((name) => `${name}: 0`)
      .join(", ")} };
const hexSlice = () => unmodeled("util.inspect of an ArrayBuffer");
${
  sources[0].source.includes("function isDataView(")
    ? UTIL_BINDINGS
    : UTIL_BINDINGS.replace(
        "  isDate:",
        "  isDataView: makeTypeCheck((value) => primordials.ArrayBufferIsView(value) && primordials.TypedArrayPrototypeGetSymbolToStringTag(value) === undefined),\n  isDate:",
      )
}
const bindings = {
  types: typesBinding,
  util: utilBinding,
  constants: { os: { signals: {} } },
  string_decoder: { encodings: [] },
  config: { hasIntl: true },
  icu: { getStringWidth: () => unmodeled("util.inspect of a long array with text outside ASCII") },
  uv: {
    getErrorMap: () => unmodeled("util.getSystemErrorMap"),
    getErrorMessage: () => unmodeled("util.getSystemErrorMessage"),
  },
};
const internalBinding = (name) => bindings[name];
const utilProcess = {
  versions: { openssl: true, amaro: true },
  platform: "${process.platform}",
  get noDeprecation() { return process.noDeprecation; },
  emitWarning: () => process.getBuiltinModule("tla-ts:host:process.emitWarning"),
  get nextTick() { return process.nextTick; },
  cwd: () => process.cwd(),
  get env() { return process.env; },
  get stdout() { return process.stdout; },
  get pid() { return process.pid; },
};
const getStream = (stream) =>
  stream === process.stdout || stream === process.stderr || stream === process.stdin
    ? {
        isTTY: stream.isTTY,
        on() {},
        write() {},
        getColorDepth: stream === process.stdin ? undefined : () => internal["internal/tty"].getColorDepth(),
      }
    : stream;
const fromHex = Uint8Array.fromHex.bind(Uint8Array);
const internal = {
${getUtilInternals(system.readLibraries?.has("crypto") ? UTIL_CRYPTO_KEYS : UTIL_KEYS, getUrlFacade(system) === undefined ? UTIL_URL : UTIL_LOADED_URL, getEncodingFacade(system) === undefined ? "TextDecoder: nodeGlobals.TextDecoder" : 'get TextDecoder() { return require("node:internal/encoding").TextDecoder; }')}};
const requireInternal = (name) => (Object.hasOwn(internal, name) ? internal[name] : leave());
internal["${DEBUG_MODULE}"] = ((process) => {
${SAFE_ARRAY_ITERATOR}
${debugCode.replace("  return logger;\n", '  if (typeof set === "string" && typeof cb !== "function") logger.enabled;\n  return logger;\n')}
initializeDebugEnv(${JSON.stringify(process.env.NODE_DEBUG)});
return { debuglog };
})(utilProcess);
${sources
  .map(
    (entry) => `internal["${entry.id}"] = ((module, internalBinding, process) => {
${getStreamedSource(entry.source).replace(/\brequire\(/g, "requireInternal(")}
return module.exports;
})({ exports: {} }, internalBinding, utilProcess);
`,
  )
  .join("")}module.exports = internal.util;
`,
  };
};

const ERRORS_DECLARATIONS = [
  "kIsNodeError",
  "messages",
  "codes",
  "classRegExp",
  "kTypes",
  "isErrorStackTraceLimitWritable",
  "makeNodeErrorForHideStackFrame",
  "makeNodeErrorWithCode",
  "E",
  "getExpectedArgumentLength",
  "getMessage",
  "determineSpecificType",
  "formatList",
];

export const getDeclaration = (source: string, name: string) =>
  new RegExp(
    `^(?:const|let|function|class) ${name}\\b(?:.*;$| = hideStackFrames\\(\\n[\\s\\S]*?\\n(?:  \\})?\\);$|[\\s\\S]*?\\n[\\])}].*(?<!\\{)$)`,
    "m",
  ).exec(source)?.[0];

const getErrorEntry = (source: string, code: string) =>
  new RegExp(`^E\\('${code}',[\\s\\S]*?\\);\\n(?=\\n?\\S|(?![\\s\\S]))`, "m").exec(source)?.[0];

const BUFFER_VIEWS = `const { Buffer } = require("node:buffer");
const FastBuffer = Buffer[Symbol.species];
const isPlainBufferClass = () => ObjectGetPrototypeOf(FastBuffer) === Uint8Array;
${LIB_VIEW_GET}`;

const ERRORS_STAND_INS = `const SystemError = undefined;
const HideStackFramesError = undefined;
const assert = ObjectAssign((value) => { if (!value) stop(); }, { fail: stop });
const lazyInternalUtilInspect = () => require("node:util");
`;

export interface NodeParts {
  ids: readonly string[];
  isWithoutBuffer?: boolean;
  errors: readonly string[] | undefined;
  declarations: Readonly<Record<string, readonly string[]>>;
  primordials: readonly string[];
}

// Node's own modules, whose errors come from the class factory and the messages of its lib/internal/errors.js.
export const getNodeParts = (options: NodeParts, system: ProgramSystem) => {
  const sources = options.ids.map((id) => getNodeSource(id, system) ?? "");
  const errorsSource = getNodeSource("internal/errors", system) ?? "";
  const declared = Object.keys(options.declarations).map((id) => ({
    source: getNodeSource(id, system) ?? "",
    names: options.declarations[id],
  }));
  const parts = [
    ...(options.errors === undefined
      ? []
      : [
          ...ERRORS_DECLARATIONS.map((name) => getDeclaration(errorsSource, name)),
          ...options.errors.map((code) => getErrorEntry(errorsSource, code)),
        ]),
    ...declared.flatMap((entry) => entry.names.map((name) => getDeclaration(entry.source, name))),
  ];
  const code = parts.join("\n");
  const words = new Set(code.match(/\w+/g));
  const names = [
    ...new Set([
      ...[errorsSource, ...declared.map((entry) => entry.source)].flatMap((text) =>
        getDestructured(text, "primordials").filter((name) => words.has(name)),
      ),
      ...options.primordials,
    ]),
  ].filter((name) => !FACADE_PRIMORDIALS.includes(name));
  const safe = getSafeClasses(
    [
      ...new Set([
        ...names,
        ...sources.flatMap((source) => getDestructured(source, "primordials")),
      ]),
    ].filter((name) => !FACADE_PRIMORDIALS.includes(name)),
    system,
  );
  if (safe === undefined || sources.includes("") || parts.some((part) => part === undefined)) {
    return undefined;
  }
  return {
    sources,
    prelude: `"use strict";
const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
const primordials = { ${safe.primordials.join(", ")} };
const { ${[...new Set([...safe.used, ...names])].filter((name) => !name.startsWith("Safe") && !Reflect.has(globalThis, name)).join(", ")} } = primordials;
${safe.code}const { ${names.filter((name) => name.startsWith("Safe")).join(", ")} } = primordials;
${options.isWithoutBuffer ? "" : BUFFER_VIEWS}${options.errors === undefined ? "" : ERRORS_STAND_INS}${code.replaceAll("require('internal/v8/startup_snapshot').namespace.isBuildingSnapshot()", "false")}
`,
  };
};

export const getNodeModules = (
  ids: readonly string[],
  sources: readonly string[],
) => `const modules = {
${sources
  .map(
    (source, index) => `"${ids[index]}": (module, exports, require, process) => {
${source}
},
`,
  )
  .join("")}};
const requireInternal = (name) => {
  if (Object.hasOwn(internal, name)) return internal[name];
  if (!Object.hasOwn(modules, name)) return leave();
  const module = {
    get exports() { return internal[name]; },
    set exports(value) { internal[name] = value; },
  };
  internal[name] = {};
  modules[name](module, internal[name], requireInternal, nodeProcess);
  return internal[name];
};
`;

const FACADE_PRIMORDIALS = [
  "ErrorCaptureStackTrace",
  "SafeArrayIterator",
  "SafePromisePrototypeFinally",
];

const getStringDecoderFacade = (system: ProgramSystem) => {
  const parts = getNodeParts(
    {
      ids: ["string_decoder"],
      errors: ["ERR_INVALID_ARG_TYPE", "ERR_INVALID_THIS", "ERR_UNKNOWN_ENCODING"],
      declarations: { "internal/util": ["normalizeEncoding", "slowCases"] },
      primordials: STRING_DECODER_BINDING_PRIMORDIALS,
    },
    system,
  );
  if (parts === undefined) return undefined;
  return {
    kind: "commonjs" as const,
    names: ["StringDecoder"],
    isComplete: true,
    text: `${parts.prelude}${STRING_DECODER_BINDING}const encodingsMap = { __proto__: null };
for (let index = 0; index < encodings.length; index++) encodingsMap[encodings[index]] = index;
const internal = {
  buffer: { Buffer },
  "internal/util": { encodingsMap, normalizeEncoding },
  "internal/errors": { codes },
};
module.exports = ((require, exports, internalBinding) => {
${parts.sources[0]}
return exports;
})((name) => internal[name], {}, () => stringDecoderBinding);
`,
  };
};

const STREAM_MODULE = "node:stream:commonjs";
const ZLIB_MODULE = "node:zlib:commonjs";
const TIMERS_MODULE = "node:timers:commonjs";
const ASSERT_MODULE = "node:assert:commonjs";
const TIMERS_PROMISES_MODULE = "node:timers/promises:commonjs";

const STREAM_SOURCES = [
  "internal/fixed_queue",
  "internal/events/abort_listener",
  ...[
    "utils",
    "state",
    "destroy",
    "end-of-stream",
    "add-abort-signal",
    "legacy",
    "from",
    "writable",
    "readable",
    "duplex",
    "duplexify",
    "transform",
    "passthrough",
    "pipeline",
    "compose",
    "duplexpair",
    "operators",
  ].map((name) => `internal/streams/${name}`),
  "stream/promises",
  "stream",
];

const STREAM_PARTS: NodeParts = {
  ids: STREAM_SOURCES,
  errors: [
    "ERR_ILLEGAL_CONSTRUCTOR",
    "ERR_INVALID_ARG_TYPE",
    "ERR_INVALID_ARG_VALUE",
    "ERR_INVALID_RETURN_VALUE",
    "ERR_METHOD_NOT_IMPLEMENTED",
    "ERR_MISSING_ARGS",
    "ERR_MULTIPLE_CALLBACK",
    "ERR_OUT_OF_RANGE",
    "ERR_STREAM_ALREADY_FINISHED",
    "ERR_STREAM_CANNOT_PIPE",
    "ERR_STREAM_DESTROYED",
    "ERR_STREAM_NULL_VALUES",
    "ERR_STREAM_PREMATURE_CLOSE",
    "ERR_STREAM_PUSH_AFTER_EOF",
    "ERR_STREAM_UNABLE_TO_PIPE",
    "ERR_STREAM_UNSHIFT_AFTER_END_EVENT",
    "ERR_STREAM_WRITE_AFTER_END",
    "ERR_UNKNOWN_ENCODING",
  ],
  declarations: {
    "internal/errors": [
      "AbortError",
      "addNumericalSeparator",
      "aggregateTwoErrors",
      "hideStackFrames",
    ],
    "internal/validators": [
      "validateInteger",
      "validateFunction",
      "validateBoolean",
      "kValidateObjectNone",
      "kValidateObjectAllowNullable",
      "kValidateObjectAllowArray",
      "kValidateObjectAllowFunction",
      "validateObject",
      "validateAbortSignal",
    ],
    "internal/util": [
      "kEmptyObject",
      "normalizeEncoding",
      "slowCases",
      "once",
      "assignFunctionName",
    ],
  },
  primordials: [
    "ArrayBufferIsView",
    "FunctionPrototypeCall",
    "ObjectAssign",
    "ObjectDefineProperty",
    "ObjectGetPrototypeOf",
    "ReflectGet",
    "SymbolFor",
    "TypedArrayPrototypeGetSymbolToStringTag",
  ],
};

// Node's own lib/stream.js and the internal modules under it, each run when another first requires it.
const getStreamFacade = (system: ProgramSystem) => {
  if (system.readLibraries?.has("stream") !== true)
    return getHostFacade("stream", "unmodeled")(system);
  const parts = getNodeParts(STREAM_PARTS, system);
  if (parts === undefined) return undefined;
  return {
    kind: "commonjs" as const,
    names: Object.keys(Object(process.getBuiltinModule("node:stream"))),
    isComplete: true,
    text: `${parts.prelude}const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
  ERR_OUT_OF_RANGE: { HideStackFramesError: ERR_OUT_OF_RANGE },
} = codes;
${SAFE_ARRAY_ITERATOR}
const ErrorCaptureStackTrace = Error.captureStackTrace;
ObjectAssign(primordials, { SafeArrayIterator, ErrorCaptureStackTrace });
function leave() { process.getBuiltinModule("tla-ts:leave"); }
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const readStack = (error) => ReflectGet(process, "nextTick", "tla-ts:stack")(error);
const nodeProcess = {
  platform: "${process.platform}",
  get nextTick() { return process.nextTick; },
  get stdout() { return process.stdout; },
  get stderr() { return process.stderr; },
};
const internal = {
  buffer: { Buffer },
  events: require("node:events"),
  string_decoder: require("node:string_decoder"),
  get async_hooks() { return require("node:async_hooks"); },
  "internal/abort_controller": {
    get AbortController() { return globalThis.AbortController; },
    get AbortSignal() { return globalThis.AbortSignal; },
  },
  "internal/assert": assert,
  "internal/async_context_frame": { current: () => ReflectGet(process, "nextTick", "tla-ts:frame") },
  "internal/async_hooks": { enabledHooksExist: () => false },
  "internal/blob": { isBlob: () => false },
  "internal/buffer": { FastBuffer },
  "internal/errors": { AbortError, aggregateTwoErrors, codes },
  get "internal/event_target"() {
    return process.getBuiltinModule(${JSON.stringify(EVENT_TARGET_ID)}) ?? {
      kResistStopPropagation: Symbol("kResistStopPropagation"),
      kWeakHandler: Symbol("kWeakHandler"),
    };
  },
  "internal/options": { getOptionValue: () => false },
  "internal/process/task_queues": { get queueMicrotask() { return globalThis.queueMicrotask; } },
  "internal/util": {
    kEmptyObject,
    normalizeEncoding,
    once,
    assignFunctionName,
    promisify: { custom: SymbolFor("nodejs.util.promisify.custom") },
    // defineLazyProperties from src/node_util.cc, whose lazy data properties hold what the module gives.
    defineLazyProperties: (target, id, keys, enumerable = true) => {
      for (const key of keys) {
        ObjectDefineProperty(target, key, {
          __proto__: null,
          value: typeof id === "string" ? requireInternal(id)[key] : requireInternal(id[key]),
          writable: true,
          enumerable,
          configurable: true,
        });
      }
    },
  },
  "internal/util/debuglog": { debuglog: () => () => {} },
  "internal/util/types": {
    isArrayBufferView: ArrayBufferIsView,
    isUint8Array: (value) => TypedArrayPrototypeGetSymbolToStringTag(value) === "Uint8Array",
  },
  "internal/validators": { validateAbortSignal, validateBoolean, validateFunction, validateInteger, validateObject },
  get "internal/webstreams/adapters"() { return unmodeled("stream conversion to and from a web stream"); },
};
${getNodeModules(
  STREAM_SOURCES,
  parts.sources.map((source) =>
    source
      .replace(
        /\b(\w+)\.stack; \/\/ eslint-disable-line no-unused-expressions/g,
        (_match, name) => `readStack(${name});`,
      )
      .replace(/\b(data|chunk)\.(buffer|byteOffset)\b/g, 'libViewGet($1, "$2")'),
  ),
)}module.exports = requireInternal("stream");
`,
  };
};

const getStreamPromisesFacade = (system: ProgramSystem) =>
  system.readLibraries?.has("stream") === true
    ? {
        kind: "commonjs" as const,
        names: Object.keys(Object(process.getBuiltinModule("node:stream/promises"))),
        isComplete: true,
        text: `module.exports = require("node:stream").promises;\n`,
      }
    : getHostFacade("stream/promises", "unmodeled")(system);

const TIMERS_PARTS: NodeParts = {
  ids: ["timers/promises"],
  errors: [
    "ERR_ILLEGAL_CONSTRUCTOR",
    "ERR_INVALID_ARG_TYPE",
    "ERR_INVALID_THIS",
    "ERR_OUT_OF_RANGE",
  ],
  declarations: {
    "internal/errors": ["AbortError", "addNumericalSeparator", "hideStackFrames"],
    "internal/validators": [
      "validateNumber",
      "validateBoolean",
      "kValidateObjectNone",
      "kValidateObjectAllowNullable",
      "kValidateObjectAllowArray",
      "kValidateObjectAllowFunction",
      "validateObject",
      "validateAbortSignal",
    ],
    "internal/util": ["kEmptyObject"],
  },
  primordials: ["ObjectAssign", "ObjectGetPrototypeOf", "PromisePrototypeThen"],
};

const getTimersFacade = (system: ProgramSystem) =>
  system.isHost
    ? {
        kind: "commonjs" as const,
        names: Object.keys(Object(process.getBuiltinModule("node:timers"))),
        isComplete: true,
        text: `${NODE_GLOBALS}module.exports = { ${["setTimeout", "clearTimeout", "setImmediate", "clearImmediate", "setInterval", "clearInterval"].map((name) => `${name}: nodeGlobals.${name}`).join(", ")} };
Object.defineProperty(module.exports, "promises", {
  configurable: true,
  enumerable: true,
  get: () => require("node:timers/promises"),
});
`,
      }
    : undefined;

const getTimersPromisesFacade = (system: ProgramSystem) => {
  const parts = getNodeParts(TIMERS_PARTS, system);
  const safePromise =
    /\nconst SafePromise = makeSafe\([\s\S]*?\n\);\n[\s\S]*?\nprimordials\.SafePromisePrototypeFinally = [\s\S]*?\n  \);\n/.exec(
      getNodeSource("internal/per_context/primordials", system) ?? "",
    )?.[0];
  if (parts === undefined || safePromise === undefined) return undefined;
  return {
    kind: "commonjs" as const,
    names: Object.keys(Object(process.getBuiltinModule("node:timers/promises"))),
    isComplete: true,
    text: `${parts.prelude}const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
  ERR_OUT_OF_RANGE: { HideStackFramesError: ERR_OUT_OF_RANGE },
} = codes;
const ErrorCaptureStackTrace = Error.captureStackTrace;
${safePromise}function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const timers = require("node:timers");
class Timeout {
  constructor(callback, after, args, isRepeated, isRefed) {
    if (isRepeated) unmodeled("timers/promises.setInterval");
    if (!isRefed) unmodeled("timers/promises with the option ref: false");
    this.timeout = timers.setTimeout(callback, after, ...args);
  }
}
class Immediate {
  constructor(callback, args) { this.immediate = timers.setImmediate(callback, ...args); }
  unref() { unmodeled("timers/promises with the option ref: false"); }
}
const internal = {
  "internal/timers": { Timeout, Immediate, insert: () => {} },
  timers: {
    clearTimeout: (item) => timers.clearTimeout(item.timeout),
    clearImmediate: (item) => timers.clearImmediate(item.immediate),
    clearInterval: () => {},
  },
  "internal/errors": { AbortError, codes },
  "internal/validators": { validateAbortSignal, validateBoolean, validateObject, validateNumber },
  "internal/util": { kEmptyObject },
  "internal/event_target": { kResistStopPropagation: Symbol("kResistStopPropagation") },
};
module.exports = ((require, module) => {
${parts.sources[0]}
return module.exports;
})((name) => internal[name], { exports: {} });
`,
  };
};

const BROTLI_LIBRARIES = [
  ["BrotliDecoder", "brotliDecoder", "Brotli decoder"],
  ["BrotliEncoder", "brotliEncoder", "Brotli encoder"],
] as const;

const getTextFacade = (id: "crypto" | "zlib") => (system: ProgramSystem) => {
  const text = system.readLibraries?.get(id);
  if (text === undefined) return getHostFacade(id, "unmodeled")(system);
  return text === ""
    ? undefined
    : {
        kind: "commonjs" as const,
        names: Object.keys(Object(process.getBuiltinModule(`node:${id}`))),
        isComplete: true,
        text: `${text}function readStream() { return ${system.readLibraries?.has("stream") ? 'require("node:stream")' : "getUnreadStream()"}; }
${id === "zlib" ? BROTLI_LIBRARIES.map((library) => `function read${library[0]}() { ${system.readLibraries?.get(library[1]) ?? `return function () { unmodeled("${library[2]}"); };`} }\n`).join("") : ""}`,
      };
};

const getMemberFacade = (parent: string, member: string) => (system: ProgramSystem) =>
  system.isHost
    ? {
        kind: "commonjs" as const,
        names: Object.keys(Object(process.getBuiltinModule(`node:${parent}/${member}`))),
        isComplete: true,
        text: `module.exports = require("node:${parent}").${member};\n`,
      }
    : undefined;

const getLearnedAssert = (system: ProgramSystem) =>
  system.readLibraries?.get("assertErrors") ?? system.readLibraries?.get("assert") ?? "";

const getAssertFacade = (system: ProgramSystem) => {
  const text = getLearnedAssert(system);
  return text === ""
    ? getHostFacade("assert", "unmodeled")(system)
    : {
        kind: "commonjs" as const,
        names: Object.keys(Object(process.getBuiltinModule("node:assert"))),
        isComplete: true,
        text: `${text}function getUrlRead(key) {
  const property = ${getUrlFacade(system) === undefined ? "undefined" : 'ObjectGetOwnPropertyDescriptor(require("node:internal/url").URL.prototype, key)'};
  return property?.get ?? property?.value;
}
`,
      };
};

const getStrictAssertFacade = (system: ProgramSystem) =>
  getLearnedAssert(system) === ""
    ? getHostFacade("assert/strict", "unmodeled")(system)
    : getMemberFacade("assert", "strict")(system);

const COMPARISON_NAMES = ["isDeepEqual", "isDeepStrictEqual", "isPartialStrictEqual"];

const getComparisonsFacade = (system: ProgramSystem) => ({
  kind: "commonjs" as const,
  names: COMPARISON_NAMES,
  isComplete: true,
  text:
    system.readLibraries?.get("comparisons") ||
    `const stop = () => process.getBuiltinModule("tla-ts:unmodeled:deep comparison");\nmodule.exports = { ${COMPARISON_NAMES.map((name) => `${name}: stop`).join(", ")} };\n`,
});

const LIBRARIES = new Map([
  ["node:path", getPathFacade],
  ["node:buffer", getBufferFacade],
  ["node:events", getEventsFacade],
  ["node:util", getUtilFacade],
  ["node:diagnostics_channel", getDiagnosticsChannelFacade],
  ["node:string_decoder", getStringDecoderFacade],
  ["node:crypto", getTextFacade("crypto")],
  ["node:zlib", getTextFacade("zlib")],
  ["node:stream", getStreamFacade],
  ["node:stream/promises", getStreamPromisesFacade],
  ["node:timers", getTimersFacade],
  ["node:timers/promises", getTimersPromisesFacade],
  ...[
    "fs",
    "fs/promises",
    "os",
    "perf_hooks",
    "worker_threads",
    "child_process",
    "net",
    "dns",
    "dns/promises",
    "http",
    "https",
    "module",
    "tty",
    "v8",
    "cluster",
    "dgram",
    "http2",
    "inspector",
    "readline",
    "readline/promises",
    "sea",
    "tls",
    "vm",
  ].map((id) => [`node:${id}`, getHostFacade(id, "host")] as const),
  ["node:assert", getAssertFacade],
  ["node:assert/strict", getStrictAssertFacade],
  ...["url", "querystring", "stream/consumers", "stream/web"].map(
    (id) => [`node:${id}`, getHostFacade(id, "unmodeled")] as const,
  ),
  ["node:path/posix", getMemberFacade("path", "posix")],
  ["node:path/win32", getMemberFacade("path", "win32")],
  ["node:util/types", getMemberFacade("util", "types")],
  [PACKAGED_PUNYCODE, getPunycodeFacade],
  [HTTP_HEADERS_MODULE, getHttpHeadersFacade],
  ["node:internal/url", getUrlFacade],
  ["node:internal/util/comparisons", getComparisonsFacade],
  ["node:internal/encoding", getEncodingFacade],
]);

const getLibrary = (name: string, system: ProgramSystem) => {
  const id = name.endsWith(":commonjs") ? name.slice(0, -":commonjs".length) : name;
  return id === "node:util" && system.readLibraries?.has("util") !== true
    ? undefined
    : LIBRARIES.get(id);
};

// Node's own stripVTControlCharacters from lib/internal/util/inspect.js, on the primordials it reads.
const getStripFunction = (system: ProgramSystem) => {
  const source = getNodeSource("internal/util/inspect", system) ?? "";
  const code = [
    /\nconst ansi = new RegExp\([\s\S]*?\n\);\n/.exec(source)?.[0],
    /\nfunction stripVTControlCharacters\(str\) \{\n[\s\S]*?\n\}\n/.exec(source)?.[0],
  ];
  const primordials = [
    ...new Set(code.join("").match(/\b(?:String|RegExp)Prototype\w+/g) ?? []),
  ].map(getPrimordial);
  return code.some((part) => part === undefined) ||
    primordials.some((primordial) => primordial === undefined)
    ? undefined
    : `const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
const { ${primordials.map((primordial) => primordial?.split(":")[0]).join(", ")} } = { ${primordials.join(", ")} };
const validateString = (value) => { if (typeof value !== "string") stop(); };
${code.join("")}export { stripVTControlCharacters };
`;
};

const getUtilStubs = (system: ProgramSystem) => {
  if (!system.isHost) return undefined;
  const strip = getStripFunction(system);
  const host: object = Object(process.getBuiltinModule("node:util"));
  const firstKeys = getFirstKeys(Object.entries(host));
  const stubbed = Object.keys(host).filter(
    (key) =>
      key !== "TextEncoder" &&
      key !== "TextDecoder" &&
      (key !== "stripVTControlCharacters" || strip === undefined),
  );
  return {
    kind: "module" as const,
    names: Object.keys(host),
    isComplete: true,
    text: `const host = process.getBuiltinModule("node:util");
${NODE_GLOBALS}export const TextEncoder = host.TextEncoder;
export const TextDecoder = nodeGlobals.TextDecoder;
${UTIL_STUB}${stubbed.map((key) => `export const ${key} = ${firstKeys.get(Reflect.get(host, key)) === key ? `stub(${JSON.stringify(key)}, ${typeof Reflect.get(host, key) === "function" ? "function () {}" : "{}"})` : firstKeys.get(Reflect.get(host, key))};\n`).join("")}${strip ?? ""}export default host;
`,
  };
};

interface Facade {
  kind: "module" | "commonjs";
  names: string[];
  isComplete: boolean;
  text: string;
}

const UNREAD_SUFFIX = ":unread";

const getModeledFacade = (name: string, system: ProgramSystem) => {
  const names =
    name === "node:async_hooks"
      ? ["AsyncLocalStorage", "AsyncResource"]
      : name === "node:process"
        ? PROCESS_EXPORTS
        : undefined;
  const library = getLibrary(name, system)?.(system);
  if (name === "node:util" && library === undefined) return getUtilStubs(system);
  return names !== undefined
    ? {
        kind: "module" as const,
        names,
        isComplete: false,
        text: `const host = process.getBuiltinModule(${JSON.stringify(name)});\n${names.map((inner) => `export const ${inner} = host.${inner};\n`).join("")}export default host;\n`,
      }
    : library === undefined || name.endsWith(":commonjs")
      ? library
      : {
          kind: "module" as const,
          names: library.names,
          isComplete: library.isComplete,
          text: `import library from ${JSON.stringify(`${name}:commonjs`)};\nexport default library;\nexport const { ${library.names.join(", ")} } = library;\n`,
        };
};

const getUnreadNames = (
  name: string,
  facade: Facade,
  system: ProgramSystem,
  entryKind: ProgramFile["kind"],
) =>
  system.isHost && facade.kind === "module"
    ? (name === "node:process"
        ? getProcessExports(entryKind === "commonjs")
        : Object.keys(Object(process.getBuiltinModule(name)))
      ).filter((key) => !facade.names.includes(key))
    : [];

const getBuiltinFacade = (
  name: string,
  system: ProgramSystem,
  entryKind: ProgramFile["kind"],
): Facade | undefined => {
  if (!name.endsWith(UNREAD_SUFFIX)) return getModeledFacade(name, system);
  const id = name.slice(0, -UNREAD_SUFFIX.length);
  const facade = getModeledFacade(id, system);
  return facade === undefined
    ? undefined
    : {
        ...facade,
        text: `${facade.text}${getUnreadNames(id, facade, system, entryKind)
          .map((key) => getUnreadExport(id.slice("node:".length), key))
          .join("")}`,
      };
};

const getRuntimeImports = (literal: ts.StringLiteralLike) =>
  literal
    .getSourceFile()
    .statements.filter(
      (statement) => isImportDeclaration(statement) || isExportDeclaration(statement),
    )
    .filter(
      (statement) =>
        (isImportDeclaration(statement)
          ? statement.importClause?.phaseModifier !== SK.TypeKeyword
          : !statement.isTypeOnly) &&
        statement.moduleSpecifier !== undefined &&
        isStringLiteralLike(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === literal.text,
    );

const getBuiltinSpecifier = (
  literal: ts.StringLiteralLike,
  system: ProgramSystem,
  entryKind: ProgramFile["kind"],
) => {
  if (
    system.isHost &&
    !literal.text.startsWith("node:") &&
    (literal.getSourceFile().fileName.startsWith("node:") ||
      !process.getBuiltinModule("node:module").isBuiltin(literal.text))
  ) {
    return undefined;
  }
  const isCall = isCallExpression(literal.parent);
  const builtin = literal.text.startsWith("node:") ? literal.text : `node:${literal.text}`;
  // Node warns that punycode is deprecated, except where a file under node_modules requires it.
  const isPackaged =
    builtin === "node:punycode" &&
    isCall &&
    /[\\/]node_modules[\\/]/.test(literal.getSourceFile().fileName);
  const named = isPackaged ? PACKAGED_PUNYCODE : builtin;
  const name = isCall && LIBRARIES.has(named) ? `${named}:commonjs` : named;
  const facade = getBuiltinFacade(name, system, entryKind);
  if (facade === undefined || (isCall && facade.kind === "module")) return undefined;
  const unread = getUnreadNames(name, facade, system, entryKind);
  let isReadingUnread = false;
  for (const statement of getRuntimeImports(literal)) {
    const bindings = isImportDeclaration(statement)
      ? statement.importClause?.namedBindings
      : undefined;
    const exported = isExportDeclaration(statement) ? statement.exportClause : undefined;
    const names = [
      ...(bindings !== undefined && isNamedImports(bindings) ? bindings.elements : []),
      ...(exported !== undefined && isNamedExports(exported) ? exported.elements : []),
    ]
      .filter((element) => !element.isTypeOnly)
      .map((element) => (element.propertyName ?? element.name).text);
    const isEvery =
      (bindings !== undefined && isNamespaceImport(bindings)) ||
      (isExportDeclaration(statement) && exported === undefined) ||
      (exported !== undefined && isNamespaceExport(exported));
    const others = names.filter((inner) => inner !== "default" && !facade.names.includes(inner));
    const unmodeled = others.find((inner) => !unread.includes(inner));
    if ((isEvery && !facade.isComplete && !system.isHost) || unmodeled !== undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't import ${unmodeled ?? "every export"} of ${literal.text}, of which it models ${LIST_FORMAT.format(facade.names)}`,
        statement.moduleSpecifier,
      );
    }
    isReadingUnread ||= others.length > 0 || (isEvery && unread.length > 0);
  }
  return isReadingUnread ? `${name}${UNREAD_SUFFIX}` : name;
};

const isInnerModuleKind = (kind: ProgramFile["kind"]) => kind !== "script" && kind !== "commonjs";

const transpileFile = (
  path: string,
  text: string,
  kind: ProgramFile["kind"],
  names: ParsedNames,
  options: TranspileOptions = {},
) =>
  transpile(
    // Node reads a hashbang as a comment.
    text.replace(/^#!.*/, (line) => " ".repeat(line.length)),
    path,
    isInnerModuleKind(kind),
    names,
    { ...options, wrapper: kind === "commonjs" ? WRAPPER : undefined },
  );

const createPlaceholderFile = () =>
  ts.factory.createSourceFile(
    [],
    ts.factory.createToken(ts.SyntaxKind.EndOfFileToken),
    ts.NodeFlags.None,
  );

const MAX_PREPARED_SOURCE_FILES = 256;
const preparedSourceFileCache = new Map<string, ts.SourceFile>();

const prepareFile = (
  path: string,
  text: string,
  kind: ProgramFile["kind"],
  transpiled: ReturnType<typeof transpile>,
  names: ParsedNames,
) => {
  const isInnerModule = isInnerModuleKind(kind);
  const expectedFormat = isInnerModule ? ts.ModuleKind.ESNext : ts.ModuleKind.CommonJS;
  const isReusableTranspiled =
    !/\.[cm]?tsx?$/.test(path) &&
    !transpiled.isRespelled &&
    transpiled.sourceFile.text === transpiled.code &&
    transpiled.sourceFile.impliedNodeFormat === expectedFormat &&
    findLineBrokenLets(transpiled.sourceFile).length === 0;
  const sourceFile = record(
    isReusableTranspiled
      ? transpiled.sourceFile
      : parse(transpiled.code, path, { isModule: isInnerModule }, transpiled.isRespelled),
    path,
    names,
    kind === "commonjs" ? WRAPPER : undefined,
  );
  const isWrittenWrapped =
    kind === "commonjs" &&
    !/\.[cm]?ts$/.test(path) &&
    isReusableTranspiled &&
    /\b(?:require|import)\b/.test(text);
  let written: Map<string, ts.StringLiteralLike>;
  let sourceSpecifiers: SpecifierEntry[] | undefined;
  if (kind === "commonjs" && !/\.[cm]?ts$/.test(path)) {
    if (isWrittenWrapped) {
      const collected = collectSpecifierEntries(sourceFile, kind);
      written = collected.map;
      sourceSpecifiers = collected.entries;
    } else if (/\b(?:require|import)\b/.test(text)) {
      written = getSpecifiers(parseFile(path, text), kind);
    } else {
      written = new Map<string, ts.StringLiteralLike>();
    }
  } else if (isReusableTranspiled) {
    const collected = collectSpecifierEntries(sourceFile, kind);
    written = collected.map;
    sourceSpecifiers = collected.entries;
  } else {
    written = getSpecifiers(transpiled.sourceFile, kind);
  }
  return {
    path,
    text,
    kind,
    written,
    sourceSpecifiers,
    sourceFile,
    isWrittenWrapped,
    isRespelled: transpiled.isRespelled,
  };
};

const getCommonJsLoadFailure = (
  file: ReturnType<typeof prepareFile>,
  nodeParse: ReturnType<typeof getNodeParses>[number],
) =>
  file.kind === "commonjs" &&
  hasEarlyError(file.sourceFile, nodeParse) &&
  hasModuleSyntax(file.path, file.text)
    ? `tla-ts can't print the warning, with Node's process id, that Node prints where it fails to load the ES module ${file.path} as CommonJS`
    : undefined;

const rejectEntry = (
  file: ReturnType<typeof prepareFile>,
  nodeParse: ReturnType<typeof getNodeParses>[number],
) => {
  const failure = getCommonJsLoadFailure(file, nodeParse);
  if (failure !== undefined) throw new TlaCommonJsLoadError(failure);
  if (file.kind === "script") rejectScriptEarlyErrors(file.sourceFile);
  else rejectEarlyErrors(file.sourceFile, nodeParse);
};

export const rejectModuleEntry = (
  source: string,
  fileName: string,
  system = getHostSystem(),
  compiledText?: string,
) =>
  atSourceLocations(fileName, system, (names) => {
    const isFile = system.fileExists(fileName);
    const path = isFile ? system.realpath(system.resolvePath(fileName)) : fileName;
    const text = compiledText ?? getCompiledText(path, source.toWellFormed(), system);
    if (system.isHost) getRunProgram(fileName, {}, system);
    const kind = isFile ? getModuleFormat(path, text, system) : "module";
    const transpiled = transpileFile(path, text, kind, names, { parsedFiles: system.parsedFiles });
    if (isInnerModuleKind(kind) && !hasPortedEarlyError(transpiled.code)) return;
    const file = prepareFile(path, text, kind, transpiled, names);
    const parser = createModulesParser();
    try {
      rejectEntry(file, getNodeParses([file.sourceFile], parser)[0]);
    } finally {
      parser?.close();
    }
  });

const MAX_GLOBAL_TEXT_HASH_CACHE = 1024;
const globalTextHashCache = new Map<string, { readonly text: string; readonly hash: string }>();
const MAX_STUB_LITERAL_CACHE = 4096;
const stubLiteralCache = new Map<string, ts.StringLiteral>();
const getCachedStubLiteral = (
  path: string,
  spec: string,
  isRequire: boolean,
): ts.StringLiteral | undefined => {
  // oxlint-disable-next-line tla-ts/no-joined-keys -- the cache drops its oldest entry, which nested tables would change
  const key = `${path}\0${isRequire ? 1 : 0}\0${spec}`;
  const cached = stubLiteralCache.get(key);
  if (cached !== undefined) return cached;
  const stub = ts.createSourceFile(
    path,
    isRequire ? `require(${JSON.stringify(spec)})` : `import ${JSON.stringify(spec)}`,
    ts.ScriptTarget.ESNext,
    true,
  );
  const stmt = stub.statements[0];
  const literal = isRequire
    ? isExpressionStatement(stmt) &&
      isCallExpression(stmt.expression) &&
      isStringLiteral(stmt.expression.arguments[0])
      ? stmt.expression.arguments[0]
      : undefined
    : isImportDeclaration(stmt) && isStringLiteral(stmt.moduleSpecifier)
      ? stmt.moduleSpecifier
      : undefined;
  if (literal !== undefined) {
    if (stubLiteralCache.size >= MAX_STUB_LITERAL_CACHE) {
      const oldest = stubLiteralCache.keys().next().value;
      if (oldest !== undefined) stubLiteralCache.delete(oldest);
    }
    stubLiteralCache.set(key, literal);
  }
  return literal;
};
const MAX_NODE_MODULES_REL_RESOLVE_CACHE = 4096;
const nodeModulesRelResolveCache = new Map<
  string,
  { readonly file: string; readonly realFile: string }
>();

const loadFiles = (
  source: string,
  fileName: string,
  isModule: boolean,
  host: Pick<
    JsTlaSteps,
    "isTest262Host" | "candidates" | "domTables" | "isStrict" | "isCompiled" | "isService"
  >,
  domModel: string | undefined,
  names: ParsedNames,
  system: ProgramSystem,
  realm: HostRealm,
  isPruned: boolean,
): { files: ProgramFile[]; isPruning: boolean } => {
  let isPruning = false;
  const unitsEnabled = areModuleUnitsEnabled();
  const nodeEnv = system.getEnvironmentVariable("NODE_ENV") ?? "";
  const textHashCache = new Map<string, string>();
  const getRawTextHash = (path: string, text: string): string => {
    const cached = textHashCache.get(path);
    if (cached !== undefined) return cached;
    const globalHit = globalTextHashCache.get(path);
    if (globalHit !== undefined && globalHit.text === text) {
      textHashCache.set(path, globalHit.hash);
      return globalHit.hash;
    }
    const hashed = hashString(text);
    textHashCache.set(path, hashed);
    if (globalTextHashCache.size >= MAX_GLOBAL_TEXT_HASH_CACHE) {
      const oldest = globalTextHashCache.keys().next().value;
      if (oldest !== undefined) globalTextHashCache.delete(oldest);
    }
    globalTextHashCache.set(path, { text, hash: hashed });
    return hashed;
  };
  const staticFormats = new Map<string, "commonjs" | "module" | undefined>();
  const getKnownStaticFormat = (path: string): "commonjs" | "module" | undefined => {
    const key = `${path.slice(0, path.lastIndexOf("/") + 1)}*${/\.[^./]*$/.exec(path)?.[0] ?? ""}`;
    if (staticFormats.has(key)) return staticFormats.get(key);
    const format = getStaticModuleFormat(path, system);
    staticFormats.set(key, format);
    return format;
  };
  const typelessManifestCache = new Map<string, string | undefined>();
  const getCachedTypelessManifest = (target: string, targetText: string): string | undefined => {
    if (typelessManifestCache.has(target)) return typelessManifestCache.get(target);
    const m = getTypelessManifest(target, targetText, system);
    typelessManifestCache.set(target, m);
    return m;
  };
  const kindCache = new Map<string, "commonjs" | "module">();
  const moduleSyntaxCache = new Map<string, boolean>();
  const cachedMetaByPath = new Map<string, ParsedFileMeta | null>();
  const getValidMeta = (
    path: string,
    text: string,
    formatHint: "commonjs" | "module" | "auto",
  ): ParsedFileMeta | undefined => {
    const known = cachedMetaByPath.get(path);
    if (known !== undefined) return known ?? undefined;
    const key = computeFileMetaKey(formatHint, path, getRawTextHash(path, text), nodeEnv);
    const loaded = loadParsedFileMeta(key);
    if (
      loaded !== undefined &&
      (!loaded.isPruned || isPruned) &&
      loaded.envReads.every(
        ([envName, expected]) => system.getEnvironmentVariable(envName) === expected,
      )
    ) {
      cachedMetaByPath.set(path, loaded);
      kindCache.set(path, loaded.resolvedKind);
      moduleSyntaxCache.set(path, loaded.hasModuleSyntax);
      return loaded;
    }
    cachedMetaByPath.set(path, null);
    return undefined;
  };
  const getCachedModuleSyntax = (path: string, text: string): boolean => {
    const known = moduleSyntaxCache.get(path);
    if (known !== undefined) return known;
    if (unitsEnabled && path !== fileName) {
      const hint = getKnownStaticFormat(path) ?? "auto";
      const meta = getValidMeta(path, text, hint);
      if (meta !== undefined) return meta.hasModuleSyntax;
    }
    const syntax = hasModuleSyntax(path, text);
    moduleSyntaxCache.set(path, syntax);
    return syntax;
  };
  const getKind = (path: string, text: string): "commonjs" | "module" => {
    if (host.isTest262Host === true) return "module";
    const known = kindCache.get(path);
    if (known !== undefined) return known;
    const staticFormat = getKnownStaticFormat(path);
    if (staticFormat !== undefined) {
      kindCache.set(path, staticFormat);
      return staticFormat;
    }
    if (unitsEnabled && path !== fileName) {
      const meta = getValidMeta(path, text, "auto");
      if (meta !== undefined) return meta.resolvedKind;
    }
    const resolved = getCachedModuleSyntax(path, text) ? "module" : "commonjs";
    kindCache.set(path, resolved);
    return resolved;
  };
  const readFile = (path: string) => {
    const text = system.readFile(path);
    if (text === undefined) throw new TlaTypeScriptError(`Can't read ${path}`);
    return text;
  };
  const isScript = !isModule;
  if (isScript && !/\bimport\s*\(/.test(source)) {
    const wrapper = host.isStrict === true ? STRICT_WRAPPER : undefined;
    const transpiled = transpile(
      host.isCompiled === true ? source : getCompiledText(fileName, source, system),
      fileName,
      IS_NOT_MODULE,
      names,
      { wrapper, isStripped: host.isCompiled },
    );
    const sourceFile = record(
      parse(transpiled.code, fileName, { isModule: false }, transpiled.isRespelled),
      fileName,
      names,
      wrapper,
    );
    // Node runs nothing of a script that it fails to parse.
    rejectScriptEarlyErrors(sourceFile);
    return {
      files: [
        {
          sourceFile,
          path: fileName,
          kind: "script",
          targets: new Map(),
          exportNames: [],
        },
      ],
      isPruning: false,
    };
  }
  const resolveModule = createModuleResolver(fileName, system);
  const resolve = (literal: ts.StringLiteralLike) => {
    const isReq =
      isCallExpression(literal.parent) &&
      isIdentifier(literal.parent.expression) &&
      literal.parent.expression.text === "require";
    const sfFileName = literal.getSourceFile().fileName;
    const specText = literal.text;
    const isFastNmRel =
      !isReq &&
      (sfFileName.includes("/node_modules/") || sfFileName.startsWith("node_modules/")) &&
      (specText.startsWith("./") || specText.startsWith("../")) &&
      /\.(?:[cm]?[jt]sx?|json)$/.test(specText);
    const fastKey = isFastNmRel ? `${sfFileName}\0${specText}` : undefined;
    if (fastKey !== undefined) {
      const hit = nodeModulesRelResolveCache.get(fastKey);
      if (
        hit !== undefined &&
        system.fileExists(hit.file) &&
        getRealPath(hit.file) === hit.realFile
      ) {
        return hit.file;
      }
    }
    const file = resolveTypedModule(resolveModule, literal, { isRequire: isReq }, fileName, system);
    if (file === undefined) return undefined;
    if (fastKey !== undefined) {
      if (nodeModulesRelResolveCache.size >= MAX_NODE_MODULES_REL_RESOLVE_CACHE) {
        const oldest = nodeModulesRelResolveCache.keys().next().value;
        if (oldest !== undefined) nodeModulesRelResolveCache.delete(oldest);
      }
      nodeModulesRelResolveCache.set(fastKey, { file, realFile: getRealPath(file) });
    }
    return file;
  };
  const getRealPath = (path: string) => system.realpath(system.resolvePath(path));
  const entry = system.fileExists(fileName) ? getRealPath(fileName) : fileName;
  const numbers = new Map([[entry, 1]]);
  if (
    system.readLibraries?.has("timers") &&
    getLibrary(TIMERS_PROMISES_MODULE, system) !== undefined
  ) {
    numbers.set(TIMERS_PROMISES_MODULE, 2);
  }
  if (getUrlFacade(system) !== undefined) numbers.set(URL_MODULE, numbers.size + 1);
  if (getEncodingFacade(system) !== undefined) numbers.set(ENCODING_MODULE, numbers.size + 1);
  const files: ProgramFile[] = [];
  const esmImported = new Set<string>([entry]);
  const cjsTexts = new Map<string, string>();
  const cjsAnalyses = new Map<
    string,
    { exports: readonly string[]; reexports: readonly string[] }
  >();
  const preparsed = new Map<string, Set<string>>();
  const preparse = (path: string, text: string): Set<string> => {
    const found = preparsed.get(path);
    if (found !== undefined) return found;
    const analysis = cjsAnalyses.get(path) ?? parseCommonJs(text);
    cjsAnalyses.set(path, analysis);
    const innerNames = new Set(analysis.exports);
    preparsed.set(path, innerNames);
    for (const reexport of analysis.reexports) {
      const call = ts.createSourceFile(
        path,
        `require(${JSON.stringify(reexport)})`,
        ts.ScriptTarget.ESNext,
        true,
      );
      const statement = call.statements[0];
      const literal =
        isExpressionStatement(statement) && isCallExpression(statement.expression)
          ? statement.expression.arguments[0]
          : undefined;
      const resolved =
        literal !== undefined && isStringLiteral(literal) ? resolve(literal) : undefined;
      if (resolved === undefined) continue;
      const target = getRealPath(resolved);
      const targetText = readFile(target);
      if (target.endsWith(".js") || getKind(target, targetText) === "commonjs") {
        for (const name of preparse(target, targetText)) innerNames.add(name);
      }
    }
    return innerNames;
  };
  const compiledTexts = new Map<string, string>();
  const readCompiled = (path: string) => {
    const found = compiledTexts.get(path);
    if (found !== undefined) return found;
    const text = getCompiledText(path, readFile(path), system);
    compiledTexts.set(path, text);
    return text;
  };
  const entryText = host.isCompiled === true ? source : getCompiledText(entry, source, system);
  const entryKind = getKind(entry, entryText);
  const facades = new Map<string, string>();
  const hasCandidates = (host.candidates ?? []).length > 0;
  interface PendingFileMeta {
    readonly fileIndex: number;
    readonly metaKey: string;
    readonly resolvedKind: "commonjs" | "module";
    readonly isPruned: boolean;
    readonly specifiers: readonly ParsedFileSpecifier[];
    readonly builtinModuleIds: readonly string[];
    readonly isNamingEventTarget: boolean;
    readonly isNamingDomException: boolean;
    readonly envReads: readonly (readonly [string, string | undefined])[];
    readonly isRespelled: boolean;
  }
  const pendingFileMetas: PendingFileMeta[] = [];
  const numberGlobalLibraries = (
    named: Pick<PendingFileMeta, "isNamingEventTarget" | "isNamingDomException">,
  ) => {
    for (const library of GLOBAL_LIBRARIES) {
      if (
        named[library.field] &&
        !numbers.has(library.path) &&
        library.getFacade(system) !== undefined
      ) {
        numbers.set(library.path, numbers.size + 1);
      }
    }
  };
  const prepare = (path: string) => {
    const original = facades.get(path);
    const builtin =
      GLOBAL_LIBRARIES.find((library) => library.path === path)?.getFacade(system) ??
      (path.startsWith("node:") ? getBuiltinFacade(path, system, entryKind) : undefined);
    const text =
      builtin !== undefined
        ? builtin.text
        : path === DOM_MODULE && domModel !== undefined
          ? domModel
          : path === IO_MODULE
            ? IO_MODEL
            : original !== undefined
              ? `export * from ${JSON.stringify(original)};\nexport { default } from ${JSON.stringify(original)};\nexport const __esModule = true;\n`
              : path === entry
                ? entryText
                : readCompiled(path);
    if (path.endsWith(".json")) return { path, text, kind: "json" as const };
    let rawTextHash: string | undefined;
    let metaKey: string | undefined;
    if (unitsEnabled && path !== entry && !hasCandidates) {
      const formatHint: "commonjs" | "module" | "auto" =
        builtin !== undefined
          ? builtin.kind
          : path === DOM_MODULE || path === IO_MODULE
            ? "module"
            : host.isTest262Host === true
              ? "module"
              : (getKnownStaticFormat(path) ?? "auto");
      rawTextHash = getRawTextHash(path, text);
      metaKey = computeFileMetaKey(formatHint, path, rawTextHash, nodeEnv);
      const cachedMeta = getValidMeta(path, text, formatHint);
      if (cachedMeta !== undefined) {
        return {
          path,
          text,
          kind: cachedMeta.resolvedKind,
          rawTextHash,
          metaKey,
          cachedMeta,
        };
      }
    }
    const kind =
      builtin !== undefined
        ? builtin.kind
        : path === DOM_MODULE || path === IO_MODULE
          ? "module"
          : path !== entry
            ? getKind(path, text)
            : isScript
              ? "script"
              : system.fileExists(entry)
                ? getKind(path, text)
                : "module";
    const prepared = prepareFile(
      path,
      text,
      kind,
      transpileFile(path, text, kind, names, {
        isImported: path !== entry,
        isStripped: path === entry && host.isCompiled === true,
        parsedFiles: system.parsedFiles,
      }),
      names,
    );
    return { ...prepared, rawTextHash, metaKey, cachedMeta: undefined };
  };
  const warnings = new Map<string, FileWarning>();
  const warn = (path: string, warning: FileWarning) => {
    if (!warnings.has(path)) warnings.set(path, warning);
  };
  // Node warns once for each package.json, where it first reads a module of it.
  const entryManifest = system.fileExists(entry)
    ? getTypelessManifest(entry, entryText, system)
    : undefined;
  const warnTypelessImport = (path: string, text: string, node?: ts.Node) => {
    const manifest = path === entry ? undefined : getTypelessManifest(path, text, system);
    if (manifest === undefined || manifest === entryManifest) return;
    warn(path, {
      kind: "typeless",
      manifest,
      stop: new TlaTypeScriptError(
        `tla-ts can't print the warning, with Node's process id, that Node prints where it reads ${path} as an ES module by its syntax, as ${manifest} names no type`,
        node,
      ),
    });
  };
  const load = (
    file: ReturnType<typeof prepare>,
    nodeParse: ReturnType<typeof getNodeParses>[number],
  ) => {
    const path = file.path;
    if (file.kind === "json") {
      files.push({
        sourceFile: createPlaceholderFile(),
        path,
        kind: "json",
        targets: new Map(),
        exportNames: [],
        json: isJson(file.text.replace(/^\uFEFF/, "")) ? file.text : undefined,
        rawText: file.text,
      });
      return;
    }
    if (file.cachedMeta !== undefined) {
      const meta = file.cachedMeta;
      const text = file.text;
      const kind = file.kind;
      const isFacade = path.startsWith("node:");
      const resolvedSpecs: {
        spec: string;
        isRequire: boolean;
        targetPath: string;
        isBuiltin: boolean;
        needsFacade: boolean;
      }[] = [];
      let canUseFastPath = true;
      const fastMissingRequires = new Set<string>();
      for (let i = 0; i < meta.specifiers.length; i++) {
        const entrySpec = meta.specifiers[i];
        const spec = entrySpec.text;
        const isRequire = entrySpec.isRequire;
        const literal = getCachedStubLiteral(path, spec, isRequire);
        if (literal === undefined) {
          canUseFastPath = false;
          break;
        }
        const builtin =
          kind === "module" && !isRequire && spec === IO_MODULE && host.isService === true
            ? IO_MODULE
            : (isRequire ? kind === "commonjs" : kind === "module")
              ? getBuiltinSpecifier(literal, system, entryKind)
              : undefined;
        if (builtin !== undefined) {
          resolvedSpecs.push({
            spec,
            isRequire,
            targetPath: builtin,
            isBuiltin: true,
            needsFacade: false,
          });
          continue;
        }
        if (isFacade) continue;
        let found: string | undefined;
        try {
          found = resolve(literal);
        } catch {
          // HACK: the general path below resolves the import again and reports the error
          canUseFastPath = false;
          break;
        }
        if (found === undefined) {
          if (isRequire && kind === "commonjs") {
            if (resolveModule(literal, IS_REQUIRE).failure !== undefined) {
              fastMissingRequires.add(spec);
              continue;
            }
            if (!/^\.\.?\//.test(spec)) continue;
          }
          canUseFastPath = false;
          break;
        }
        if (!/\.([cm]?[jt]sx?|json)$/.test(found)) {
          continue;
        }
        const target = getRealPath(found);
        const targetText = target.endsWith(".json") ? undefined : readCompiled(target);
        if (
          isRequire &&
          targetText !== undefined &&
          getKind(target, targetText) === "commonjs" &&
          getCachedModuleSyntax(target, targetText)
        ) {
          continue;
        }
        if (!isRequire && targetText !== undefined && !facades.has(path)) {
          const manifest = getCachedTypelessManifest(target, targetText);
          if (manifest !== undefined && manifest !== entryManifest) {
            canUseFastPath = false;
            break;
          }
        }
        const needsFacade =
          kind === "commonjs" &&
          !target.endsWith(".json") &&
          getKind(target, readCompiled(target)) === "module";
        resolvedSpecs.push({
          spec,
          isRequire,
          targetPath: target,
          isBuiltin: false,
          needsFacade,
        });
      }
      if (canUseFastPath) {
        if (meta.isPruned) isPruning = true;
        const targets = new Map<string, number>();
        for (let i = 0; i < resolvedSpecs.length; i++) {
          const item = resolvedSpecs[i];
          if (!numbers.has(item.targetPath)) numbers.set(item.targetPath, numbers.size + 1);
          if (!item.isRequire) esmImported.add(item.targetPath);
          if (item.needsFacade) {
            const facade = `${item.targetPath}.facade.mjs`;
            if (!facades.has(facade)) {
              facades.set(facade, item.targetPath);
              numbers.set(facade, numbers.size + 1);
            }
          }
          targets.set(item.spec, numbers.get(item.targetPath) ?? 0);
        }
        if (!isFacade) numberGlobalLibraries(meta);
        for (const id of isFacade ? [] : meta.builtinModuleIds) {
          const builtin = getBuiltinModuleFile(id);
          if (
            isBuiltinModule(realm, id) &&
            getLibrary(builtin, system) !== undefined &&
            !numbers.has(builtin)
          ) {
            numbers.set(builtin, numbers.size + 1);
          }
        }
        if (kind === "commonjs") {
          cjsTexts.set(path, text);
          if (meta.hasCjsAnalysis) {
            cjsAnalyses.set(path, { exports: meta.cjsExports, reexports: meta.cjsReexports });
          }
        }
        let parsedSourceFile: ts.SourceFile | undefined;
        const ensureSourceFile = () => {
          if (parsedSourceFile !== undefined) return parsedSourceFile;
          // oxlint-disable-next-line tla-ts/no-joined-keys -- the cache drops its oldest entry, which nested tables would change
          const sfKey = `${file.metaKey}\0${path}`;
          const cachedSf = preparedSourceFileCache.get(sfKey);
          if (cachedSf !== undefined) {
            preparedSourceFileCache.delete(sfKey);
            preparedSourceFileCache.set(sfKey, cachedSf);
            parsedSourceFile = record(
              cachedSf,
              path,
              names,
              kind === "commonjs" ? WRAPPER : undefined,
            );
            return parsedSourceFile;
          }
          const isInnerModule = isInnerModuleKind(kind);
          let sf: ts.SourceFile;
          if (meta.strippedCode !== undefined) {
            sf = parse(
              meta.strippedCode,
              path,
              { isModule: isInnerModule },
              meta.isRespelled === true,
            );
          } else {
            const transpiled = transpileFile(path, text, kind, names, {
              isImported: true,
              isStripped: false,
              parsedFiles: system.parsedFiles,
            });
            const expectedFormat = isInnerModule ? ts.ModuleKind.ESNext : ts.ModuleKind.CommonJS;
            const isReusableTranspiled =
              !/\.[cm]?tsx?$/.test(path) &&
              !transpiled.isRespelled &&
              transpiled.sourceFile.text === transpiled.code &&
              transpiled.sourceFile.impliedNodeFormat === expectedFormat &&
              findLineBrokenLets(transpiled.sourceFile).length === 0;
            sf = isReusableTranspiled
              ? transpiled.sourceFile
              : parse(transpiled.code, path, { isModule: isInnerModule }, transpiled.isRespelled);
          }
          if (preparedSourceFileCache.size >= MAX_PREPARED_SOURCE_FILES) {
            const oldest = preparedSourceFileCache.keys().next().value;
            if (oldest !== undefined) preparedSourceFileCache.delete(oldest);
          }
          preparedSourceFileCache.set(sfKey, sf);
          parsedSourceFile = record(sf, path, names, kind === "commonjs" ? WRAPPER : undefined);
          return parsedSourceFile;
        };
        files.push({
          sourceFile: createPlaceholderFile(),
          path,
          kind,
          targets,
          failures: new Map(),
          missingRequires: fastMissingRequires,
          exportNames: [],
          isRejected: false,
          names: [],
          rawText: text,
          rawTextHash: file.rawTextHash,
          transpiledTextLength: meta.transpiledTextLength,
          cachedMeta: meta,
          ensureSourceFile,
        });
        return;
      }
      // Fallback: lazily parse and run normal load path.
      const prepared = prepareFile(
        path,
        text,
        kind,
        transpileFile(path, text, kind, names, {
          isImported: true,
          isStripped: false,
          parsedFiles: system.parsedFiles,
        }),
        names,
      );
      const fallbackNodeParse = getNodeParses([prepared.sourceFile], parser)[0];
      load(
        {
          ...prepared,
          rawTextHash: file.rawTextHash,
          metaKey: file.metaKey,
          cachedMeta: undefined,
        },
        fallbackNodeParse,
      );
      return;
    }
    const text = file.text;
    const kind = file.kind;
    const written = file.written;
    const sourceFile = file.sourceFile;
    const isWrittenWrapped = file.isWrittenWrapped;
    const wrapperFunction =
      isWrittenWrapped &&
      sourceFile.statements.length === 1 &&
      isExpressionStatement(sourceFile.statements[0]) &&
      isParenthesizedExpression(sourceFile.statements[0].expression)
        ? sourceFile.statements[0].expression.expression
        : undefined;
    let unwrappedWritten: Map<string, ts.StringLiteralLike> | undefined;
    const getUnwrappedLiteral = (specifier: string, fallback: ts.StringLiteralLike) => {
      if (!isWrittenWrapped) return fallback;
      unwrappedWritten ??= getSpecifiers(parseFile(path, text), kind);
      return unwrappedWritten.get(specifier) ?? fallback;
    };
    if (path === entry) rejectEntry(file, nodeParse);
    const failure = path === entry ? undefined : getCommonJsLoadFailure(file, nodeParse);
    if (failure !== undefined)
      warn(path, { kind: "commonjs", stop: new TlaTypeScriptError(failure) });
    const isRejected = path !== entry && kind !== "script" && hasEarlyError(sourceFile, nodeParse);
    const directory = path.slice(0, path.lastIndexOf("/"));
    const candidates = isRejected
      ? []
      : (host.candidates ?? []).flatMap((candidate) => {
          const directoryEnd = candidate.lastIndexOf("/");
          if (getRealPath(candidate.slice(0, directoryEnd)) !== directory) return [];
          const call = ts.createSourceFile(
            path,
            `import(${JSON.stringify(`./${candidate.slice(directoryEnd + 1)}`)})`,
            ts.ScriptTarget.ESNext,
            true,
          ).statements[0];
          const literal =
            isExpressionStatement(call) && isImportCall(call.expression)
              ? call.expression.arguments[0]
              : undefined;
          return literal !== undefined && isStringLiteral(literal)
            ? [[literal.text, literal] as const]
            : [];
        });
    const requested = new Map([...written, ...candidates]);
    let fileHadDeadPruned = false;
    const fileEnvReads = new Map<string, string | undefined>();
    const isDead = (call: ts.CallExpression) => {
      const isSkipped =
        isPruned && isDeadCode(call, { isInnerProcessDeclared: false }, system, fileEnvReads);
      if (isSkipped) {
        isPruning = true;
        fileHadDeadPruned = true;
      }
      return isSkipped;
    };
    const failures = new Map<string, ResolutionFailure>();
    const missingRequires = new Set<string>();
    const isFacade = path.startsWith("node:");
    const activeSpecifiers = (() => {
      if (isRejected || written.size === 0) return new Map<string, ts.StringLiteralLike>();
      if (file.sourceSpecifiers === undefined) return getSpecifiers(sourceFile, kind, isDead);
      const filtered = new Map<string, ts.StringLiteralLike>();
      const entries = file.sourceSpecifiers;
      for (let index = 0; index < entries.length; index++) {
        const specifierItem = entries[index];
        if (specifierItem.requireCall !== undefined && isDead(specifierItem.requireCall)) continue;
        filtered.set(specifierItem.specifier, specifierItem.literal);
      }
      return filtered;
    })();
    const targets = new Map(
      [...activeSpecifiers, ...candidates].flatMap((specifierEntry) => {
        const literal = requested.get(specifierEntry[0]);
        const builtin =
          literal === undefined
            ? undefined
            : kind === "module" &&
                !isCallExpression(literal.parent) &&
                literal.text === DOM_MODULE &&
                path === entry &&
                domModel !== undefined
              ? DOM_MODULE
              : kind === "module" &&
                  !isCallExpression(literal.parent) &&
                  literal.text === IO_MODULE &&
                  host.isService === true
                ? IO_MODULE
                : (
                      isCallExpression(literal.parent)
                        ? kind === "commonjs" && !isImportCall(literal.parent)
                        : kind === "module"
                    )
                  ? getBuiltinSpecifier(literal, system, entryKind)
                  : undefined;
        if (builtin !== undefined) {
          if (!numbers.has(builtin)) numbers.set(builtin, numbers.size + 1);
          if (
            literal === undefined ||
            !(isCallExpression(literal.parent) && !isImportCall(literal.parent))
          ) {
            esmImported.add(builtin);
          }
          return [[specifierEntry[0], numbers.get(builtin) ?? 0] as const];
        }
        if (isFacade) return [];
        let found: string | undefined;
        if (literal !== undefined) {
          try {
            found = resolve(literal);
          } catch (error) {
            if (isWrittenWrapped && error instanceof TlaTypeScriptError) {
              found = resolve(getUnwrappedLiteral(specifierEntry[0], literal));
            } else {
              throw error;
            }
          }
        }
        const isRequired =
          found === undefined &&
          literal !== undefined &&
          kind === "commonjs" &&
          isCallExpression(literal.parent) &&
          !isImportCall(literal.parent);
        if (isRequired && resolveModule(literal, IS_REQUIRE).failure !== undefined) {
          missingRequires.add(specifierEntry[0]);
        } else if (
          isRequired &&
          /^\.\.?\//.test(literal.text) &&
          ts.findAncestor(literal, (node) => node !== wrapperFunction && isConditional(node)) ===
            undefined
        ) {
          throw new TlaTypeScriptError(
            `tla-ts can't load the module ${literal.text}`,
            specifierEntry[1],
          );
        }
        const missing =
          found === undefined &&
          literal !== undefined &&
          (!isCallExpression(literal.parent) || isImportCall(literal.parent))
            ? resolveModule(literal, IS_NOT_REQUIRE)
            : undefined;
        if (missing?.failure !== undefined) failures.set(specifierEntry[0], missing.failure);
        if (
          literal !== undefined &&
          isImportCall(literal.parent) &&
          isOnlyImportCalled(sourceFile, specifierEntry[0]) &&
          missing?.isMissing === true
        ) {
          return [[specifierEntry[0], 0] as const];
        }
        if (found === undefined || !/\.([cm]?[jt]sx?|json)$/.test(found)) return [];
        const target = getRealPath(found);
        const isRequire =
          literal !== undefined &&
          isCallExpression(literal.parent) &&
          !isImportCall(literal.parent);
        const targetText = target.endsWith(".json") ? undefined : readCompiled(target);
        if (
          isRequire &&
          targetText !== undefined &&
          getKind(target, targetText) === "commonjs" &&
          getCachedModuleSyntax(target, targetText)
        ) {
          return [];
        }
        if (!isRequire && targetText !== undefined && !facades.has(path)) {
          warnTypelessImport(target, targetText, specifierEntry[1]);
        }
        if (!numbers.has(target)) numbers.set(target, numbers.size + 1);
        if (!isRequire) esmImported.add(target);
        const facade = `${target}.facade.mjs`;
        if (
          kind === "commonjs" &&
          !target.endsWith(".json") &&
          !facades.has(facade) &&
          getKind(target, readCompiled(target)) === "module"
        ) {
          facades.set(facade, target);
          numbers.set(facade, numbers.size + 1);
        }
        return [[specifierEntry[0], numbers.get(target) ?? 0] as const];
      }),
    );
    const namedGlobals = {
      isNamingEventTarget: !isFacade && isNamingEventTarget(sourceFile),
      isNamingDomException: !isFacade && isNamingDomException(sourceFile),
    };
    numberGlobalLibraries(namedGlobals);
    const fileBuiltinModuleIds = isFacade ? [] : getBuiltinModuleIds(sourceFile);
    for (const id of fileBuiltinModuleIds) {
      const builtin = getBuiltinModuleFile(id);
      if (
        isBuiltinModule(realm, id) &&
        getLibrary(builtin, system) !== undefined &&
        !numbers.has(builtin)
      ) {
        numbers.set(builtin, numbers.size + 1);
      }
    }
    if (kind === "commonjs") cjsTexts.set(path, text);
    const fileIndex = files.length;
    files.push({
      sourceFile,
      path,
      kind,
      targets,
      failures,
      missingRequires,
      exportNames: [],
      isRejected,
      names:
        candidates.length === 0 ? [] : process.getBuiltinModule("node:fs").readdirSync(directory),
      rawText: text,
      rawTextHash: file.rawTextHash,
      transpiledTextLength: sourceFile.text.length,
    });
    if (
      file.metaKey !== undefined &&
      (kind === "commonjs" || kind === "module") &&
      !isRejected &&
      failure === undefined &&
      !warnings.has(path) &&
      candidates.length === 0 &&
      failures.size === 0
    ) {
      const metaSpecifiers: ParsedFileSpecifier[] = [];
      for (const [spec] of activeSpecifiers) {
        const lit = requested.get(spec);
        if (lit === undefined) continue;
        metaSpecifiers.push({
          text: spec,
          isRequire: isCallExpression(lit.parent) && !isImportCall(lit.parent),
        });
      }
      pendingFileMetas.push({
        fileIndex,
        metaKey: file.metaKey,
        resolvedKind: kind,
        isPruned: fileHadDeadPruned,
        specifiers: metaSpecifiers,
        builtinModuleIds: fileBuiltinModuleIds,
        ...namedGlobals,
        envReads: [...fileEnvReads],
        isRespelled: file.isRespelled === true,
      });
    }
  };
  const loadWave = (start: number): void => {
    const wave = [...numbers.keys()].slice(start);
    if (wave.length === 0) return;
    const outcomes: ReturnType<typeof getOutcome<ReturnType<typeof prepare>>>[] = [];
    for (const path of wave) {
      const outcome = getOutcome(() => prepare(path));
      outcomes.push(outcome);
      if ("error" in outcome) break;
    }
    const parsed = outcomes.flatMap((outcome) =>
      "value" in outcome &&
      outcome.value.kind !== "json" &&
      outcome.value.cachedMeta === undefined &&
      (outcome.value.path === entry || outcome.value.kind !== "script")
        ? [outcome.value.sourceFile]
        : [],
    );
    const nodeParses = getNodeParses(parsed, parser);
    for (const outcome of outcomes) {
      if ("error" in outcome) throw outcome.error;
      const file = outcome.value;
      load(
        file,
        file.kind === "json" || file.cachedMeta !== undefined
          ? undefined
          : nodeParses[parsed.indexOf(file.sourceFile)],
      );
    }
    loadWave(start + wave.length);
  };
  const parser = createModulesParser();
  try {
    loadWave(0);
  } finally {
    parser?.close();
  }
  // A program that calls import() runs Node's code for it.
  const fileHasImportCall = new Uint8Array(files.length);
  let isImporting = false;
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    if (file.cachedMeta !== undefined) continue;
    const text = file.sourceFile.text;
    if (!text.includes("import")) continue;
    const positions = findMatchPositions(text, IMPORT_WORD_PATTERN);
    if (positions.length === 0) continue;
    const visit = (node: ts.Node): boolean => {
      if (node.kind <= SK.LastToken) return false;
      if (node.pos >= 0 && !hasPositionInRange(positions, node.pos, node.end)) return false;
      return isImportCall(node) || (forEachChild(node, visit) ?? false);
    };
    if (visit(file.sourceFile)) {
      fileHasImportCall[index] = 1;
      isImporting = true;
    }
  }
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    if (file.kind === "commonjs" && (isImporting || esmImported.has(file.path))) {
      const text = cjsTexts.get(file.path);
      if (text !== undefined) file.exportNames = getWrapperNames(preparse(file.path, text));
    }
  }
  for (let i = 0; i < pendingFileMetas.length; i++) {
    const pending = pendingFileMetas[i];
    const file = files[pending.fileIndex];
    if (fileHasImportCall[pending.fileIndex] === 1 || warnings.has(file.path)) continue;
    const sfText = file.sourceFile.text;
    const cjs = file.kind === "commonjs" ? cjsAnalyses.get(file.path) : undefined;
    const cachedSyntax = moduleSyntaxCache.get(file.path);
    const meta: ParsedFileMeta = {
      resolvedKind: pending.resolvedKind,
      hasModuleSyntax:
        cachedSyntax !== undefined
          ? cachedSyntax
          : pending.resolvedKind === "module"
            ? true
            : getCachedModuleSyntax(file.path, file.rawText ?? sfText),
      isPruned: pending.isPruned,
      transpiledTextLength: sfText.length,
      specifiers: pending.specifiers,
      isProcessDeclared: isProcessDeclared(file.sourceFile),
      hasEvalOrFunction: hasEvalOrFunctionCalls(file.sourceFile),
      hasTimeZoneWord: /\btimeZone\b/.test(sfText),
      hasProcessWord: PROCESS_WORD.test(sfText),
      hasTimerValue: /\bsetTimeout\b/.test(sfText),
      builtinModuleIds: pending.builtinModuleIds,
      isNamingEventTarget: pending.isNamingEventTarget,
      isNamingDomException: pending.isNamingDomException,
      hasCjsAnalysis: cjs !== undefined,
      cjsExports: cjs?.exports ?? [],
      cjsReexports: cjs?.reexports ?? [],
      envReads: pending.envReads,
      intlLiteralsJson: serializeFileLiterals(file.sourceFile, file.rawTextHash),
      strippedCode: /\.[cm]?tsx?$/.test(file.path) ? sfText : undefined,
      isRespelled: pending.isRespelled,
    };
    file.cachedMeta = meta;
    saveParsedFileMeta(pending.metaKey, meta);
  }
  const withFacades = files.map((file) => ({
    ...file,
    facade: numbers.get(`${file.path}.facade.mjs`),
    warning: warnings.get(file.path),
  }));
  return {
    files: isImporting
      ? [
          ...withFacades,
          {
            sourceFile: parse(
              transpile(NODE_IMPORT, "node-import.js", IS_NOT_MODULE, names).code,
              "node-import.js",
              { isModule: false },
            ),
            path: "node:internal/modules/esm/import",
            kind: "host" as const,
            targets: new Map(),
            exportNames: [],
          },
        ]
      : withFacades,
    isPruning,
  };
};

const NAME = String.raw`[A-Za-z_][A-Za-z0-9_]*`;
const LEADING_NAME = new RegExp(String.raw`^\s*(${NAME})`);

const getBindings = (text: string) => {
  const list = String.raw`${NAME}(?:\s*,\s*${NAME})*`;
  const patterns = [
    new RegExp(String.raw`(?:\bLET\s+|\n[ \t]+)(${NAME})(?:\(([^()\n]*)\))?\s*==`, "g"),
    new RegExp(String.raw`^${NAME}\(([^()\n]*)\)\s*==`, "gm"),
    new RegExp(String.raw`(?:\\A|\\E|\bCHOOSE)\s+(${list})\s*(?:\\in\b|:)`, "g"),
    new RegExp(String.raw`[{[,]\s*(${NAME})\s*\\in\b`, "g"),
    new RegExp(String.raw`<<(${list})>>\s*\\in\b`, "g"),
    new RegExp(String.raw`\bLAMBDA\s+(${list})\s*:`, "g"),
  ];
  const code = text.replace(
    /"[^"\\\n]*(?:\\.[^"\\\n]*)*"/g,
    (literal) => `"${" ".repeat(literal.length - 2)}"`,
  );
  return patterns.flatMap((pattern) =>
    [...code.matchAll(pattern)].flatMap((match) =>
      match
        .slice(1)
        .flatMap((group) => (group ?? "").split(","))
        .flatMap((part) => LEADING_NAME.exec(part)?.[1] ?? [])
        .map((name) => ({ name, index: match.index })),
    ),
  );
};

const getEntryFramesText = (files: readonly ProgramFile[], system: ProgramSystem) => {
  if (files[0].kind !== "module") return "Empty";
  if (!system.isHost) return "<<>>";
  const isTyped = isLinkedSyncEntry(files[0].path, system);
  const isWarned =
    isTypelessModule(files[0].path, system) || files.some((file) => file.warning !== undefined);
  const [synchronous, asynchronous] = [false, true].map((isAsync) => {
    const frames = getEntryFrames({ isTyped, isWarned, isAsync });
    return frames === undefined ? "Empty" : `<<${frames.map(getUnitsOf).join(", ")}>>`;
  });
  return `IF isAsync THEN ${asynchronous} ELSE ${synchronous}`;
};

const getHostFileLocation = (file: ProgramFile, system: ProgramSystem) => {
  if (file.kind === "script" || file.path.startsWith("node:")) return undefined;
  const path = system.resolvePath(file.path);
  return file.kind === "commonjs" && !/\.[cm]?ts$/.test(file.path)
    ? system.getNativePath(path)
    : pathToFileURL(path).href;
};

const getHostBuiltinModule = (
  files: readonly ProgramFile[],
  fileIds: readonly number[],
  realm: HostRealm,
) => {
  const ids = new Set(
    files.flatMap((file) =>
      file.path.startsWith("node:")
        ? []
        : file.cachedMeta !== undefined
          ? file.cachedMeta.builtinModuleIds
          : getBuiltinModuleIds(file.sourceFile),
    ),
  );
  const numbers = new Map(files.map((file, index) => [file.path, fileIds[index]]));
  const cases = [
    ...[...ids].map(
      (id) =>
        `id = ${getUnitsOf(id)} -> ${isBuiltinModule(realm, id) ? (numbers.get(getBuiltinModuleFile(id)) ?? -1) : 0}`,
    ),
    ...(numbers.has(getBuiltinModuleFile("node:events")) && !ids.has(EVENT_TARGET_ID)
      ? [`id = ${getUnitsOf(EVENT_TARGET_ID)} -> ${numbers.get(EVENT_TARGET_MODULE) ?? 0}`]
      : []),
    ...(numbers.has(ENCODING_MODULE) && !ids.has("node:util")
      ? [
          `id = ${getUnitsOf("node:util")} -> ${numbers.get(getBuiltinModuleFile("node:util")) ?? 0}`,
        ]
      : []),
  ];
  return cases.length === 0
    ? "HostBuiltinModule(id) == -2"
    : `HostBuiltinModule(id) ==\n  CASE ${[...cases, "OTHER -> -2"].join("\n    [] ")}`;
};

const PROCESS_WORD = /\bprocess\b/;

// util.callbackify calls nextTick from Node's own util.js.
const TICK_WORDS = /\b(?:nextTick|callbackify)\b/;

const isNamingNextTick = (files: readonly ProgramFile[]) =>
  files.some(
    (file) =>
      (!file.path.startsWith("node:") || file.path === STREAM_MODULE) &&
      TICK_WORDS.test(file.rawText ?? file.sourceFile.text),
  );

const REACT_PATH = /\/node_modules\/react(?:-dom)?\//;

const hasProcessWordInFiles = (files: readonly ProgramFile[]) =>
  files.some((file) =>
    file.cachedMeta !== undefined
      ? file.cachedMeta.hasProcessWord
      : PROCESS_WORD.test(file.sourceFile.text),
  );

const getHostProcessKey = (files: readonly ProgramFile[], entry: string, system: ProgramSystem) =>
  getHostProcessKeyFromHost(hasProcessWordInFiles(files) ? system.getProcess() : undefined, entry);

const getHostProcess = (
  files: readonly ProgramFile[],
  entry: string,
  system: ProgramSystem,
  environment: HostEnvironment,
) =>
  formatHostProcessDef(
    hasProcessWordInFiles(files) ? system.getProcess() : undefined,
    entry,
    "HostProcess",
    environment,
  );

const getHostNavigator = (words: ReadonlySet<string>, system: ProgramSystem) => {
  const host = words.has("navigator") ? system.getNavigator() : undefined;
  return host === undefined
    ? `HostNavigator(key) == IF key = "known" THEN FALSE ELSE Empty`
    : `HostNavigator(key) ==
  CASE key = "known" -> TRUE
    [] key = "userAgent" -> ${getUnitsOf(host.userAgent)}
    [] key = "platform" -> ${getUnitsOf(host.platform)}
    [] key = "language" -> ${getUnitsOf(host.language)}`;
};

const parseDateStringsCache = new Map<string, readonly string[]>();
const MAX_PARSE_DATE_CACHE = 1024;

const extractParseDateStrings = (text: string): string[] => {
  const out = new Set<string>();
  for (const match of text.matchAll(/(["'`])((?:(?!\1)[^\\\n]){1,100})\1/g)) {
    out.add(match[2]);
  }
  return [...out];
};

interface ParsedDateFileEntry {
  readonly valid: readonly (readonly [string, number])[];
  readonly nan: readonly string[];
}

const parsedDateResultsCache = new WeakMap<(value: string) => number, Map<string, number>>();
const parsedDateFileCache = new WeakMap<
  (value: string) => number,
  Map<string, ParsedDateFileEntry>
>();
const parsedDateBaseCache = new WeakMap<(value: string) => number, ParsedDateFileEntry>();
const MAX_PARSED_DATE_RESULTS = 16384;
const MAX_PARSED_DATE_FILES = 1024;
const BASE_PARSE_DATE_STRINGS = [...new Set(["[object Object]", ...STRING_VALUES, ...DATE_VALUES])];

const getHostParseDate = (
  inputs: readonly { cacheKey?: string; getText: () => string }[],
  words: ReadonlySet<string>,
  realm: HostRealm,
): Pick<CodeDefinition, "code" | "text"> => {
  const parseDate = realm.parseDate;
  if (!words.has("Date") || parseDate === undefined) {
    return { text: "HostParseDate(u) == [found |-> FALSE]" };
  }
  let resultCache = parsedDateResultsCache.get(parseDate);
  if (resultCache === undefined) {
    resultCache = new Map<string, number>();
    parsedDateResultsCache.set(parseDate, resultCache);
  }
  const evalDateString = (innerString: string) => {
    let time = resultCache!.get(innerString);
    if (time === undefined) {
      time = parseDate(innerString);
      if (resultCache!.size >= MAX_PARSED_DATE_RESULTS) resultCache!.clear();
      resultCache!.set(innerString, time);
    }
    return time;
  };
  let baseEntry = parsedDateBaseCache.get(parseDate);
  if (baseEntry === undefined) {
    const valid: (readonly [string, number])[] = [];
    const nan: string[] = [];
    for (let i = 0; i < BASE_PARSE_DATE_STRINGS.length; i++) {
      const s = BASE_PARSE_DATE_STRINGS[i];
      const time = evalDateString(s);
      if (Number.isNaN(time)) nan.push(s);
      else valid.push([s, time]);
    }
    baseEntry = { valid, nan };
    parsedDateBaseCache.set(parseDate, baseEntry);
  }
  let fileCache = parsedDateFileCache.get(parseDate);
  if (fileCache === undefined) {
    fileCache = new Map<string, ParsedDateFileEntry>();
    parsedDateFileCache.set(parseDate, fileCache);
  }
  const validMap = new Map<string, number>();
  const nanSet = new Set<string>();
  const ingestEntry = (entry: ParsedDateFileEntry) => {
    const valid = entry.valid;
    for (let i = 0; i < valid.length; i++) {
      const pair = valid[i];
      if (!validMap.has(pair[0])) validMap.set(pair[0], pair[1]);
    }
    const nan = entry.nan;
    for (let i = 0; i < nan.length; i++) nanSet.add(nan[i]);
  };
  ingestEntry(baseEntry);
  for (let i = 0; i < inputs.length; i++) {
    const item = inputs[i];
    if (item.cacheKey !== undefined) {
      let entry = fileCache.get(item.cacheKey);
      if (entry === undefined) {
        let cached = parseDateStringsCache.get(item.cacheKey);
        if (cached === undefined) {
          cached = extractParseDateStrings(item.getText());
          if (parseDateStringsCache.size >= MAX_PARSE_DATE_CACHE) {
            const oldest = parseDateStringsCache.keys().next().value;
            if (oldest !== undefined) parseDateStringsCache.delete(oldest);
          }
          parseDateStringsCache.set(item.cacheKey, cached);
        }
        const valid: (readonly [string, number])[] = [];
        const nan: string[] = [];
        for (let j = 0; j < cached.length; j++) {
          const s = cached[j];
          const time = evalDateString(s);
          if (Number.isNaN(time)) nan.push(s);
          else valid.push([s, time]);
        }
        entry = { valid, nan };
        if (fileCache.size >= MAX_PARSED_DATE_FILES) {
          const oldest = fileCache.keys().next().value;
          if (oldest !== undefined) fileCache.delete(oldest);
        }
        fileCache.set(item.cacheKey, entry);
      }
      ingestEntry(entry);
    } else {
      const extracted = extractParseDateStrings(item.getText());
      for (let j = 0; j < extracted.length; j++) {
        const s = extracted[j];
        const time = evalDateString(s);
        if (Number.isNaN(time)) nanSet.add(s);
        else if (!validMap.has(s)) validMap.set(s, time);
      }
    }
  }
  const arms: (readonly [CodeNode, CodeNode])[] = [];
  for (const [innerString, time] of validMap) {
    arms.push([
      apply("=", ["u", codeUnits(innerString)]),
      recordOf([
        ["found", "TRUE"],
        ["time", getNumber(time)],
      ]),
    ] as const);
  }
  const nanUnits: CodeNode[] = [];
  for (const innerString of nanSet) nanUnits.push(codeUnits(innerString));
  if (nanUnits.length === 1) {
    arms.push([
      apply("=", ["u", nanUnits[0]]),
      recordOf([
        ["found", "TRUE"],
        ["time", getNumber(Number.NaN)],
      ]),
    ] as const);
  } else if (nanUnits.length > 1) {
    arms.push([
      apply("\\in", ["u", setOf(nanUnits)]),
      recordOf([
        ["found", "TRUE"],
        ["time", getNumber(Number.NaN)],
      ]),
    ] as const);
  }
  return {
    code: defineOperator(
      "HostParseDate",
      ["u"],
      onLine(withInnerLines(caseOf(arms, recordOf([["found", "FALSE"]])), 4), 2),
    ),
  };
};

const MODULE_GROUPS = new Set(["79-proxy.tla", "86-promise.tla", "88-modules.tla"]);

const getLaidOutText = (definition: unknown) => {
  const ranges: WeakMap<object, SourceRange> = parenthesizedRanges;
  return JSON.stringify(definition, (_key, value: unknown) =>
    typeof value === "object" && value !== null && ranges.has(value)
      ? { ...value, parenthesized: ranges.get(value) }
      : value,
  );
};

const checkReferenceLayout = (
  laidOut: ReturnType<typeof layOutModule>,
  reference: ReturnType<typeof layOutModule>,
  named: readonly NamedDefinition[],
  referenceNamed: readonly NamedDefinition[],
) => {
  const getWords = (items: readonly NamedDefinition[]) =>
    JSON.stringify(items.map((item) => [item.definition.name, item.names, item.reads]));
  const definitions = laidOut.module.definitions;
  const referenceDefinitions = reference.module.definitions;
  const differing =
    getWords(named) !== getWords(referenceNamed)
      ? "the words of its definitions"
      : laidOut.length !== reference.length || laidOut.getText() !== reference.getText()
        ? "its text"
        : JSON.stringify([laidOut.texts.parsed, laidOut.texts.strings]) !==
            JSON.stringify([reference.texts.parsed, reference.texts.strings])
          ? "the texts it adds to TLC's order of strings"
          : definitions.length !== referenceDefinitions.length
            ? "its definitions"
            : definitions.find(
                (definition, position) =>
                  getLaidOutText(definition) !== getLaidOutText(referenceDefinitions[position]),
              )?.name;
  if (differing !== undefined) {
    throw new TlaTypeScriptError(
      `tla-ts's stored code lays out differently from its trees: ${differing}`,
    );
  }
};

interface SourceOptions {
  isModule?: boolean;
  model?: JsTlaSteps;
  system?: ProgramSystem;
  /** Releases the TypeScript project after the last pass that loads imports. */
  releaseParsedFiles?: () => void;
  learned?: readonly LearnedSource[];
  learnedHost?: readonly Value[];
  /** Whether the run can compile again with the variables that a program reads by names it computes. */
  isEnvironmentLearned?: boolean;
}

const MOST_LEARNED_HOST_KEYS = 20_000;

const isHostKey = (key: Value) => {
  const kind = getSequenceElements(key)?.[0];
  return kind === "intl" || kind === "locale" || kind === "env" || kind === "envNames";
};

const getLearnedHostKeys = (keys: readonly Value[], kind: "intl" | "locale" | "env" | "envNames") =>
  keys.flatMap((key) => {
    const elements = getSequenceElements(key);
    return elements?.[0] === kind ? [elements[1]] : [];
  });

const getHostAnswer = (key: Value, realm: HostRealm, system: ProgramSystem) => {
  const elements = getSequenceElements(key);
  const environment = system.getProcess()?.env ?? [];
  if (elements?.[0] === "envNames") {
    return `[found |-> "envNames", names |-> <<${environment.map((pair) => printCode(codeUnits(pair[0]))).join(", ")}>>]`;
  }
  if (elements?.[0] === "env") {
    const name = getUnitsText(elements[1]);
    const pair = environment.find((item) => item[0] === name);
    return pair === undefined
      ? `[found |-> "env", isSet |-> FALSE]`
      : `[found |-> "env", isSet |-> TRUE, value |-> ${printCode(codeUnits(pair[1]))}]`;
  }
  return elements?.[0] === "intl"
    ? getIntlAnswer(elements[1], realm.timeZone)
    : elements?.[0] === "locale"
      ? printCode(getLocaleEntry(realm.getLocale?.(getUnitsText(elements[1]))))
      : undefined;
};

const runtimeHashCache = new WeakMap<JsTlaRuntime, string>();

const getRuntimeHash = (runtime: JsTlaRuntime): string => {
  const cached = runtimeHashCache.get(runtime);
  if (cached !== undefined) return cached;
  const realm = runtime.realm;
  const parts: string[] = [
    String(UNIT_FORMAT_VERSION),
    realm.locale ?? "",
    realm.timeZone ?? "",
    realm.getLocale === undefined ? "0" : "1",
    realm.parseDate === undefined ? "0" : "1",
    getHostRealmFacts(realm),
    JSON.stringify(realm.builtinModules ?? null),
    JSON.stringify(realm.scriptGlobals.map((g) => [g.name, g.record ?? ""])),
    JSON.stringify(realm.moduleGlobals.map((g) => [g.name, g.record ?? ""])),
    JSON.stringify(realm.builtInProperties.map((p) => [p.owner, p.key, p.record ?? ""])),
    JSON.stringify(runtime.families.map((f) => [f.group, f.name])),
    JSON.stringify(runtime.gates.map((g) => [g.group, g.triggers, g.stubs])),
    [...runtime.internalKeys].toSorted().join("\0"),
    [...runtime.resumableSteps].toSorted().join("\0"),
    [...runtime.globals].toSorted().join("\0"),
    String(runtime.names.size),
  ];
  const hash = hashString(parts.join("\x1f"));
  runtimeHashCache.set(runtime, hash);
  return hash;
};

const computeProgramImageKey = (
  files: readonly ProgramFile[],
  fileIds: readonly number[],
  moduleKeys: readonly string[],
  fileName: string,
  isModule: boolean,
  isRunningAgents: boolean,
  model: JsTlaSteps,
  stepsText: string,
  configText: string,
  mostCharacters: number,
  runtime: JsTlaRuntime,
  system: ProgramSystem,
  isEnvironmentLearned: boolean,
): string => {
  const parts: string[] = [
    "prog",
    String(UNIT_FORMAT_VERSION),
    getRuntimeHash(runtime),
    system.resolvePath(fileName),
    isModule ? "1" : "0",
    isRunningAgents ? "1" : "0",
    isEnvironmentLearned ? "1" : "0",
    String(mostCharacters),
    configText,
    stepsText,
    model.reads ?? "",
    model.refinementKey ?? "",
    model.hasProcess === true ? "1" : "0",
    model.isStrict === true ? "1" : "0",
    model.isCompiled === true ? "1" : "0",
    model.isTest262Host === true ? "1" : "0",
    model.isService === true ? "1" : "0",
    JSON.stringify(model.entries),
    JSON.stringify(model.extensions ?? null),
    JSON.stringify(model.assumptions ?? null),
    JSON.stringify(model.web ?? null),
    model.domTables === undefined
      ? ""
      : JSON.stringify({
          kinds: [...model.domTables.kinds.entries()].map(([k, v]) => [k, [...v]]),
          members: [...model.domTables.members.entries()].map(([k, v]) => [k, [...v]]),
          optional: [...model.domTables.optional],
          initials: model.domTables.initials,
        }),
    getHostProcessKey(files, system.getNativePath(system.resolvePath(fileName)), system),
    JSON.stringify(system.getNavigator() ?? null),
    system.getEnvironmentVariable("NODE_ENV") ?? "",
    getEntryFramesText(files, system),
    String(files.length),
  ];
  const manifests = getTypeModuleManifests(files, system);
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const resolved = system.resolvePath(file.path);
    const textHash = file.rawTextHash ?? hashString(file.rawText ?? file.sourceFile.text);
    parts.push(
      file.path,
      resolved,
      file.kind,
      String(fileIds[i]),
      moduleKeys[i],
      textHash,
      file.prunedHash ?? "shake-v1",
      file.json ?? "",
      file.isRejected === true ? "1" : "0",
      String(file.facade ?? -1),
      manifests[i] ?? "",
      getHostFileLocation(file, system) ?? "",
      JSON.stringify(
        [...file.targets.entries()].toSorted((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
      ),
      JSON.stringify(
        file.failures === undefined
          ? null
          : [...file.failures.entries()]
              .toSorted((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
              .map(([k, f]) => [k, f.name, f.code, f.message, f.url ?? ""]),
      ),
      JSON.stringify(
        file.missingRequires === undefined ? null : [...file.missingRequires].toSorted(),
      ),
      JSON.stringify(file.exportNames),
      JSON.stringify(file.names ?? null),
    );
  }
  return hashString(parts.join("\0"));
};

const runtimeAllGlobalsCache = new WeakMap<JsTlaRuntime, Set<string>>();
const prefixFileByTextIdCache = new Map<
  string,
  {
    readonly prefixDefCount: number;
    readonly prefixTextCount: number;
    readonly fileByTextId: Int32Array;
    readonly fallback: Map<string, number> | undefined;
  }
>();

export const getRuntimeAllGlobals = (runtime: JsTlaRuntime): Set<string> => {
  let cached = runtimeAllGlobalsCache.get(runtime);
  if (cached === undefined) {
    cached = new Set(runtime.globals);
    for (const global of runtime.realm.scriptGlobals) cached.add(global.name);
    for (const global of runtime.realm.moduleGlobals) cached.add(global.name);
    runtimeAllGlobalsCache.set(runtime, cached);
  }
  return cached;
};

export const compileToJsTla = (
  source: string,
  fileName: string,
  runtime: JsTlaRuntime,
  options: SourceOptions = {},
): JsTlaSpec => {
  const isModule = options.isModule ?? false;
  const model = options.model ?? { steps: SCRIPT_STEPS, entries: [] };
  const learned = options.learned ?? [];
  const baseSystem = options.system ?? getHostSystem();
  const system = {
    ...baseSystem,
    readLibraries: new Map<LearnedLibrary, string>(
      baseSystem.isHost
        ? learned.flatMap((learnedSource): [LearnedLibrary, string][] => {
            if (learnedSource.kind !== "library") return [];
            const library: [LearnedLibrary, string] = [learnedSource.name, learnedSource.text];
            const needed = NEEDED_LIBRARIES.get(learnedSource.name);
            return needed === undefined ? [library] : [[needed, ""], library];
          })
        : [],
    ),
  };
  const learnedCode = learned.filter(
    (learnedSource) =>
      learnedSource.kind !== "names" &&
      learnedSource.kind !== "clock" &&
      learnedSource.kind !== "environment" &&
      learnedSource.kind !== "library",
  );
  const isClockCompared = learned.some((learnedSource) => learnedSource.kind === "clock");
  const isRunningAgents = model.isTest262Host === true && /\$262\.agent\b/.test(source);
  const suspendingCalls = isRunningAgents ? AGENT_CALLS : new Map<string, string>();
  const config = isRunningAgents ? AGENT_CONFIG : CONFIG;
  const learnedHost = (options.learnedHost ?? []).slice(0, MOST_LEARNED_HOST_KEYS);
  const isHostLearned = (options.learnedHost ?? []).length >= MOST_LEARNED_HOST_KEYS;
  const isEnvironmentLearned =
    options.isEnvironmentLearned === true &&
    runtime.realm.getLocale !== undefined &&
    !isHostLearned &&
    !learned.some((learnedSource) => learnedSource.kind === "environment");
  const learnedHostTexts = new Set(options.learnedHost?.map((key) => formatValue(key)));
  const heapMb = getHeapLimitMb();
  const mostCharacters =
    heapMb === undefined ? MOST_BROWSER_CODE_CHARACTERS : heapMb * CODE_CHARACTERS_PER_HEAP_MB;
  const canUseProgramImage =
    model.web === undefined &&
    system.isHost &&
    model.typeChecks === undefined &&
    areModuleUnitsEnabled() &&
    globalThis.process?.env.TLA_TS_CODE_TREES === undefined &&
    learned.length === 0 &&
    learnedHost.length === 0 &&
    !isHostLearned;
  const recordedEnvReads = new Map<string, string | undefined>();
  const getTrackedEnv = (name: string) => {
    const val = system.getEnvironmentVariable(name);
    if (!recordedEnvReads.has(name)) recordedEnvReads.set(name, val);
    return val;
  };
  let programImageKey: string | undefined;
  let cachedImage: CompiledProgramImage | undefined;
  let cachedEntryCache: JsTlaEntryCacheInfo | undefined;
  let cachedTypelessModules: ReturnType<typeof getTypelessModules> extends Map<unknown, infer V>
    ? V[] | undefined
    : undefined;
  let precomputedSteps: string | undefined;
  let serviceFiles: readonly ProgramFile[] = [];
  let notes: readonly string[] = [];
  const compiled = atSourceLocations(fileName, system, (names) => {
    const loadProgram = (packageCoordinates: readonly string[]) => {
      const domModel = model.domModel?.(packageCoordinates);
      const load = (isPruned: boolean) =>
        loadFiles(
          source.toWellFormed(),
          fileName,
          isModule,
          model,
          domModel,
          names,
          system,
          runtime.realm,
          isPruned,
        );
      const pruned = getOutcome(() => load(true));
      return "value" in pruned && (!pruned.value.isPruning || isHostProcess(pruned.value.files))
        ? pruned.value.files
        : load(false).files;
    };
    const loadedFirst = loadProgram([]);
    const shaken =
      model.domModel !== undefined &&
      loadedFirst.some((file) => getNamingPackage(file, COORDINATES) !== undefined)
        ? pruneModuleGraph(loadedFirst, model.entries)
        : undefined;
    const coordinates = shaken === undefined ? undefined : findPackageNames(shaken, COORDINATES);
    const isStopped = coordinates !== undefined && coordinates.tested.length > 0;
    const loaded = isStopped ? loadProgram(coordinates.tested) : loadedFirst;
    if (
      coordinates !== undefined &&
      !isStopped &&
      coordinates.packages.size > 0 &&
      hasClickHandler(shaken ?? [])
    ) {
      const named = [...coordinates.packages.keys()].sort().slice(0, 3);
      const read = new Set(named.flatMap((name) => [...(coordinates.packages.get(name) ?? [])]));
      const more = coordinates.packages.size - named.length;
      notes = [
        `tla-ts leaves out where on the page a click happened: ${LIST_FORMAT.format(more === 0 ? named : [...named, `${more} more`])} ${coordinates.packages.size === 1 ? "reads" : "read"} ${LIST_FORMAT.format([...read].sort())}, and no check covers a branch that depends on where that is`,
      ];
    }
    options.releaseParsedFiles?.();
    system.parsedFiles.clear();
    if (model.isService === true) serviceFiles = loaded;
    const linking = getLinking(loaded, system, runtime.realm);
    const typeless = getTypelessModules(linking, isLinkedSyncEntry(fileName, system));
    const failure = linking.failure;
    if (typeof failure === "object" && failure.stderr !== undefined) {
      throw new TlaLinkError(
        `tla-ts can't run a program whose graph of ES modules Node fails to link: ${failure.name}${failure.code === "" ? "" : ` [${failure.code}]`}: ${failure.message}`,
        failure.stderr,
        [...typeless.values()],
      );
    }
    const warning = loaded.find(
      (file) =>
        file.warning !== undefined &&
        (file.warning.kind === "commonjs" || !typeless.has(file.warning.manifest)),
    )?.warning;
    if (warning !== undefined) throw warning.stop;
    const loadedModuleKeys = getModuleKeys(loaded, system);
    if (canUseProgramImage && loaded.length >= 1) {
      const candidateIds = loadedModuleKeys.map(getModuleId);
      const candidateSteps = isRunningAgents
        ? model.agentSteps
        : typeof model.steps === "string"
          ? model.steps
          : model.steps(loaded, candidateIds);
      if (candidateSteps !== undefined) {
        precomputedSteps = candidateSteps;
        programImageKey = computeProgramImageKey(
          loaded,
          candidateIds,
          loadedModuleKeys,
          fileName,
          isModule,
          isRunningAgents,
          model,
          candidateSteps,
          config,
          mostCharacters,
          runtime,
          system,
          isEnvironmentLearned,
        );
        const found = loadCompiledProgramImage(programImageKey);
        if (found !== undefined) {
          let envMatches = true;
          for (let i = 0; i < found.envReads.length; i++) {
            const [envName, envVal] = found.envReads[i];
            if (system.getEnvironmentVariable(envName) !== envVal) {
              envMatches = false;
              break;
            }
          }
          if (envMatches) {
            const hasProc = hasProcessWordInFiles(loaded);
            const resolvedEntry = system.getNativePath(system.resolvePath(fileName));
            const host = hasProc ? system.getProcess() : undefined;
            const nextParts = patchProgramHostProcess(found.parts, host, resolvedEntry);
            cachedImage =
              nextParts === found.parts
                ? found
                : {
                    ...found,
                    parts: nextParts,
                    stringModuleBytes: undefined,
                    stringModule: undefined,
                  };
            cachedEntryCache =
              programImageKey === undefined
                ? undefined
                : {
                    programImageKey,
                    hasProcessWord: hasProc,
                    hostProcessKey: getHostProcessKeyFromHost(host, resolvedEntry),
                    navigatorKey: JSON.stringify(system.getNavigator() ?? null),
                    envReads: found.envReads,
                  };
            cachedTypelessModules = [...typeless.values()];
            return undefined;
          }
        }
      }
    }
    const activeFiles =
      learnedCode.length > 0
        ? loaded
        : shaken === undefined || isStopped
          ? pruneModuleGraph(loaded, model.entries)
          : shaken;
    if (activeFiles !== loaded && typeof model.steps !== "string") {
      precomputedSteps = undefined;
    }
    const moduleKeys =
      activeFiles === loaded ? loadedModuleKeys : getModuleKeys(activeFiles, system);
    for (let i = 0; i < activeFiles.length; i++) {
      const envReads = activeFiles[i].cachedMeta?.envReads;
      if (envReads !== undefined) {
        for (let j = 0; j < envReads.length; j++) {
          if (!recordedEnvReads.has(envReads[j][0])) {
            recordedEnvReads.set(envReads[j][0], envReads[j][1]);
          }
        }
      }
    }
    const internalKeys = new Set(runtime.internalKeys);
    for (let i = 0; i < model.entries.length; i++) internalKeys.add(model.entries[i]);
    for (const key of model.web?.internalKeys ?? []) internalKeys.add(key);
    const specialized = specialize(
      activeFiles,
      moduleKeys,
      getEvalSources(
        activeFiles,
        parseEvalSource,
        parseFunctionSource,
        parseAgentSource,
        [
          ...learnedCode,
          ...(model.web === undefined ? [] : getPageScripts(model.web.page)).map((script) => ({
            kind: "agent" as const,
            source: script.source,
            isModule: script.isModule,
          })),
          ...(model.web === undefined ? [] : getPageHandlers(model.web.page)),
        ],
        model.web !== undefined,
      ),
      internalKeys,
      getTrackedEnv,
      getRuntimeAllGlobals(runtime),
      {
        hasFrameLocals: !isRunningAgents,
        isNamed: learned.some((learnedSource) => learnedSource.kind === "names"),
        isClockCompared,
        getNativePath: system.getNativePath,
        isPage: model.web !== undefined,
        scriptStarts: model.web === undefined ? new Map() : getScriptStarts(model.web.page),
        isTimed: model.web !== undefined && isPageTimed(model.web.page),
        typeChecks: model.typeChecks,
        scriptOffset: model.isStrict === true ? STRICT_WRAPPER[0].length : 0,
      },
    );
    const timerValue =
      !isModule && model.web === undefined && specialized.identifiers.has("setTimeout")
        ? activeFiles
            .map((file) => {
              if (file.cachedMeta !== undefined && !file.cachedMeta.hasTimerValue) return undefined;
              if (file.ensureSourceFile !== undefined) {
                file.sourceFile = file.ensureSourceFile();
                file.ensureSourceFile = undefined;
              }
              return findTimerValue(file.sourceFile);
            })
            .find((node) => node !== undefined)
        : undefined;
    if (timerValue !== undefined) {
      throw new TlaTypeScriptError("tla-ts can't read the value of setTimeout", timerValue);
    }
    return {
      files: activeFiles,
      moduleKeys,
      program:
        model.typeChecks === undefined
          ? specialized
          : {
              ...specialized,
              bases: [
                ...specialized.bases,
                `ProgramFileName(file) == CASE ${activeFiles
                  .map(
                    (file, index) =>
                      `file = ${getModuleId(moduleKeys[index])} -> ${JSON.stringify(file.path.slice(file.path.lastIndexOf("/") + 1))}`,
                  )
                  .join(" [] ")}`,
                ...model.typeChecks.prelude,
              ],
            },
      typelessModules: [...typeless.values()],
    };
  });
  if (cachedImage !== undefined) {
    const code = layOutLazyProgramCode(
      cachedImage.rows,
      cachedImage.parts,
      cachedImage.shipped,
      cachedImage.texts,
      programImageKey,
      cachedImage.stringModuleBytes,
      cachedImage.treeNameIndex,
      undefined,
      cachedImage.stringModule,
    );
    const view = runtime.getView(cachedImage.viewNames, cachedImage.leafNames);
    return {
      name: "Program",
      source: getRoot(model.web === undefined ? [] : (model.extensions ?? [])),
      config: cachedImage.config,
      orderView: getOrderView(cachedImage.config),
      regions: [...cachedImage.regions],
      loadModule: code.loadModule,
      codeLength: cachedImage.codeLength,
      preparedModules: [...runtime.modules, view, code.programCode],
      typelessModules: cachedTypelessModules ?? [],
      serviceFiles,
      notes,
      learnKeys: (keys) =>
        compileToJsTla(source, fileName, runtime, {
          isModule,
          model,
          system,
          isEnvironmentLearned: options.isEnvironmentLearned,
          learned: [
            ...learned,
            ...keys.filter((key) => key === undefined || !isHostKey(key)).map(getLearnedSource),
          ],
          learnedHost: [
            ...(options.learnedHost ?? []),
            ...new Map(
              keys.flatMap((key): [string, Value][] =>
                key !== undefined && isHostKey(key) ? [[formatValue(key), key]] : [],
              ),
            ).values(),
          ],
        }),
      answerHost:
        runtime.realm.getLocale === undefined || isHostLearned
          ? undefined
          : (key) =>
              learnedHostTexts.has(formatValue(key))
                ? undefined
                : getHostAnswer(key, runtime.realm, system),
      entryCache: cachedEntryCache,
    };
  }
  if (compiled === undefined) {
    throw new TlaTypeScriptError("tla-ts failed to compile the program");
  }
  const files = compiled.files;
  const fileIds = compiled.moduleKeys.map(getModuleId);
  const program = compiled.program;
  const environmentReads = getEnvironmentReads(files, isHostProcess(files));
  const isEnvironmentWhole =
    hasProcessWordInFiles(files) && (!isEnvironmentLearned || environmentReads.isWhole);
  const environment: HostEnvironment = {
    names: [
      ...new Set([
        ...environmentReads.names,
        ...getLearnedHostKeys(learnedHost, "env").map(getUnitsText),
        ...(isEnvironmentWhole ? (system.getProcess()?.env ?? []).map((pair) => pair[0]) : []),
      ]),
    ],
    isListed:
      environmentReads.isListed ||
      isEnvironmentWhole ||
      learnedHost.some((key) => getSequenceElements(key)?.[0] === "envNames"),
  };
  let hasMissingEntry = false;
  for (let i = 0; i < model.entries.length; i++) {
    if (!program.words.has(model.entries[i])) {
      hasMissingEntry = true;
      break;
    }
  }
  const isWeb = model.web !== undefined;
  const pageUrls = new Map(
    (model.web === undefined ? [] : getPageScripts(model.web.page)).map((script) => [
      script.source,
      script.url,
    ]),
  );
  const isReadingAny =
    !isWeb &&
    isReadingAnyGlobal(program, (key) => {
      const file = files[compiled.moduleKeys.indexOf(key.module)];
      if (file.ensureSourceFile !== undefined) {
        file.sourceFile = file.ensureSourceFile();
        file.ensureSourceFile = undefined;
      }
      return getConstantString(file.sourceFile, key.name, { isExported: true }) !== undefined;
    });
  const words: ReadonlySet<string> =
    hasMissingEntry || isReadingAny
      ? new Set([
          ...program.words,
          ...model.entries,
          ...(isReadingAny
            ? isModule
              ? runtime.realm.moduleGlobals
              : runtime.realm.scriptGlobals.filter((global) => global.record !== undefined)
            : []
          ).map((global) => global.name),
        ])
      : program.words;
  const hostOnly =
    isModule || isWeb
      ? undefined
      : (runtime.realm.scriptGlobals.find(
          (global) => program.identifiers.has(global.name) && global.record === undefined,
        )?.name ??
        runtime.realm.builtInProperties.find(
          (property) => property.key !== "captureStackTrace" && words.has(property.key),
        )?.key);
  if (hostOnly !== undefined) {
    throw new TlaTypeScriptError(
      `tla-ts can't run the host's ${hostOnly}, which JS.tla leaves out`,
    );
  }
  const isTicking = isNamingNextTick(files);
  const isMeetingUntakenTime =
    words.has("performance") &&
    files.some((file) => hasUntakenTime(file.rawText ?? file.sourceFile.text));
  const isStreaming =
    system.readLibraries.has("stream") && files.some((file) => file.path === STREAM_MODULE);
  const isZlibLoaded = files.some((file) => file.path === ZLIB_MODULE);
  const isCompressing = isZlibLoaded && isStreaming;
  const isAsserting =
    getLearnedAssert(system) !== "" && files.some((file) => file.path === ASSERT_MODULE);
  const hasUnreadExport = files.some((file) => file.path.endsWith(UNREAD_SUFFIX));
  const isDescribingUnread = files.some((file) =>
    hasUnreadDescriptor(file.rawText ?? file.sourceFile.text),
  );
  const isLoadingTimers = files.some((file) => file.path === TIMERS_MODULE);
  const nodeGlobalNames = [
    ...new Set(
      files.flatMap((file) =>
        file.path.startsWith("node:")
          ? getNodeGlobalNames(file.rawText ?? file.sourceFile.text)
          : [],
      ),
    ),
  ];
  const isReadingBlobStream =
    isModule &&
    words.has("Blob") &&
    words.has("stream") &&
    files.some(
      (file) =>
        !file.path.startsWith("node:") && /\bBlob\b/.test(file.rawText ?? file.sourceFile.text),
    );
  const hasTimerCustom =
    isModule &&
    (isLoadingTimers ||
      isReadingAny ||
      program.evals !== undefined ||
      files.some(
        (file) =>
          !file.path.startsWith("node:") && isTimerValueRead(file.rawText ?? file.sourceFile.text),
      ));
  const isQueuing =
    isTicking ||
    isModule ||
    program.isAsync ||
    words.has("Promise") ||
    words.has("then") ||
    program.identifiers.has("setTimeout");
  const hostProperties = isWeb
    ? []
    : isModule
      ? [
          ...runtime.realm.moduleGlobals.filter((global) => words.has(global.name)),
          ...runtime.realm.builtInProperties.filter(
            (property) =>
              words.has(property.key) ||
              (property.owner === "Error" && property.key === "stackTraceLimit"),
          ),
        ].flatMap((property) =>
          model.entries.length === 0
            ? (property.record ?? [])
            : (property.record?.replace('kind |-> "setInterval"', 'kind |-> "stepInterval"') ?? []),
        )
      : [
          ...runtime.realm.scriptGlobals.flatMap((global) =>
            words.has(global.name) && global.record !== undefined ? [global.record] : [],
          ),
          ...runtime.realm.builtInProperties.flatMap((property) =>
            words.has(property.key) && property.record !== undefined ? [property.record] : [],
          ),
          ...(model.hasProcess !== true || !isNamingGlobal(program, "process")
            ? []
            : runtime.realm.moduleGlobals.flatMap((global) =>
                global.name === "process" && global.record !== undefined ? [global.record] : [],
              )),
        ];
  const hasJsonFile = files.some((file) => file.kind === "json");
  const isModuleGateEnabled = isModule || files.length > 1 || hostProperties.length > 0;
  const hasTextEncoder = isModule && words.has("TextEncoder");
  const isIncluded = (gate: JsTlaRuntime["gates"][number]) => {
    if (
      isWeb ||
      (isModuleGateEnabled && MODULE_GROUPS.has(gate.group)) ||
      (isQueuing && gate.group === "86-promise.tla") ||
      (gate.group === "77-json.tla" && hasJsonFile) ||
      (gate.group === "87-eval.tla" && program.evals !== undefined) ||
      (isRunningAgents && gate.triggers.includes("createRealm")) ||
      (gate.group === "84" && hasTextEncoder)
    ) {
      return true;
    }
    const triggers = gate.triggers;
    for (let i = 0; i < triggers.length; i++) {
      if (words.has(triggers[i])) return true;
    }
    return false;
  };
  const kept = new Set<string>();
  const excludedGates: JsTlaRuntime["gates"][number][] = [];
  const leftOut = new Set<string>();
  for (let i = 0; i < runtime.gates.length; i++) {
    const gate = runtime.gates[i];
    if (isIncluded(gate)) {
      const reached = gate.reached;
      for (let j = 0; j < reached.length; j++) kept.add(reached[j]);
    } else {
      excludedGates.push(gate);
      leftOut.add(gate.group);
    }
  }
  const leaves: JsTlaRuntime["gates"][number]["stubs"][number][] = [];
  for (let i = 0; i < excludedGates.length; i++) {
    const gateStubs = excludedGates[i].stubs;
    for (let j = 0; j < gateStubs.length; j++) {
      if (!kept.has(gateStubs[j].name)) leaves.push(gateStubs[j]);
    }
  }
  const hostIndex = files.findIndex((file) => file.kind === "host");
  const hostFile = hostIndex === -1 ? 0 : fileIds[hostIndex];
  const wrapTicks = (text: string) => (isTicking ? `TickSetup(${text})` : text);
  const wrapGlobals = (text: string) =>
    nodeGlobalNames.length > 0 ? `NodeGlobalsSetup(${text})` : text;
  const wrapBlob = (text: string) => (isReadingBlobStream ? `BlobSetup(${text})` : text);
  const wrapHost = (text: string) =>
    hasTimerCustom
      ? `TimerCustomSetup(${wrapGlobals(wrapBlob(wrapTicks(text)))})`
      : wrapGlobals(wrapBlob(wrapTicks(text)));
  const defineHost = files.reduce(
    (text, file, index) => {
      const globals = GLOBAL_MODULES.get(file.path);
      return globals === undefined
        ? text
        : `LET e${index} == ${text} IN IF IsAbrupt(e${index}) THEN e${index} ELSE SetupGlobals(e${index}.s, ${fileIds[index]}, <<${globals.names.map((name) => `SV("${name}")`).join(", ")}>>, ${globals.isAccessor ? "TRUE" : "FALSE"})`;
    },
    wrapHost(
      isReadingAny
        ? `DefineEveryGlobal(s, HostProperties, <<${runtime.realm.moduleGlobalNames.map((name) => `SV("${name}")`).join(", ")}>>)`
        : "DefineHost(s, HostProperties)",
    ),
  );
  const hostImport =
    hostFile === 0
      ? defineHost
      : `LET g == ${defineHost} IN IF IsAbrupt(g) THEN g ELSE SetupHostImport(g.s, ${hostFile})`;
  const runTasks = isCompressing ? "OrderRunTasks" : "RunTasks";
  const isRunningPromiseJobsFirst = isTicking && !isLinkedSyncEntry(fileName, system);
  const runJobs =
    "LET j == RunJobs(p.s) IN IF IsAbrupt(j) THEN j ELSE LET u == UnhandledRejection(j.s) IN IF IsAbrupt(u) THEN u ELSE";
  const getEnd = (tasks: string) =>
    model.entries.length === 0 && words.has("MessageChannel")
      ? `LET w == ${tasks} IN IF ~IsAbrupt(w) /\\ IsPortListening(w.s) THEN Assert(FALSE, "tla-ts can't end a program whose MessagePort listens, which keeps Node running") ELSE w`
      : tasks;
  const run = isWeb
    ? `RunProgram(s) == WebRunPage(WebHosted(s, PageHostMessage, PageTimeOrigin, PageRandomSeed, PageUserName), ${getUnitsOf(model.web?.page.url ?? "")}, PageDocument)`
    : files[0].kind === "module"
      ? "RunProgram(s) == LET h == ProgramSetup(s) IN IF IsAbrupt(h) THEN h ELSE ProgramFinish(Program(h.s))"
      : isModule
        ? `RunProgram(s) == LET h == ${hostImport} IN IF IsAbrupt(h) THEN h ELSE LET p == Program(h.s) IN IF IsAbrupt(p) THEN p ELSE ${runJobs} ${getEnd(`${runTasks}(u.s)`)}`
        : hostFile !== 0
          ? `RunProgram(s) == LET h == SetupHostImport(s, ${hostFile}) IN IF IsAbrupt(h) THEN h ELSE LET p == Program(h.s) IN IF IsAbrupt(p) THEN p ELSE ${runJobs} ${runTasks}(u.s)`
          : isQueuing
            ? `RunProgram(s) == LET p == Program(s) IN IF IsAbrupt(p) THEN p ELSE ${runJobs} ${runTasks}(u.s)`
            : "RunProgram(s) == Program(s)";
  const isHosted = !isModule && hostProperties.length > 0;
  const hostState = isReadingAny ? "OrderRealmKeys(host.s, 1)" : "host.s";
  const hosted = isHosted
    ? run.replace(
        "RunProgram(s) ==",
        () =>
          `RunProgram(start) == LET host == ${wrapHost("DefineHost(start, HostProperties)")} IN IF IsAbrupt(host) THEN host ELSE LET s == ${hostState} IN`,
      )
    : run;
  const hasAgents = isRunningAgents ? "TRUE" : "FALSE";
  const runProgram =
    model.isTest262Host === true
      ? run.replace("RunProgram(s) ==", () =>
          isHosted
            ? `RunProgram(start) == LET context == DefineContextHost262(start, ${hasAgents}) IN IF IsAbrupt(context) THEN context ELSE LET host == DefineHost(context.s, HostProperties) IN IF IsAbrupt(host) THEN host ELSE LET s == ${hostState} IN`
            : `RunProgram(start) == LET host == DefineContextHost262(start, ${hasAgents}) IN IF IsAbrupt(host) THEN host ELSE LET s == host.s IN`,
        )
      : `${hosted.replace(/^RunProgram\((\w+)\) == /, "RunProgram($1) == ProgramEnd(")})`;
  const getFileText = (file: ProgramFile) => file.rawText ?? file.sourceFile.text;
  const fileTextInputs = files.map((file) => ({
    cacheKey: file.rawTextHash,
    getText: () => getFileText(file),
  }));
  let joinedFileText: string | undefined;
  const getJoinedFileText = () => (joinedFileText ??= files.map(getFileText).join("\n"));
  const intl = getHostIntl(
    files.map((file) => ({
      cacheKey: file.rawTextHash,
      precomputedLiteralsJson: file.cachedMeta?.intlLiteralsJson,
      getSourceFile: () => {
        if (file.ensureSourceFile !== undefined) {
          file.sourceFile = file.ensureSourceFile();
          file.ensureSourceFile = undefined;
        }
        return file.sourceFile;
      },
    })),
    runtime.realm.getLocale === undefined ? new Set<string>() : words,
    getLearnedHostKeys(learnedHost, "intl"),
    runtime.realm.timeZone,
  );
  const hostDefinitions: CodeDefinition[] = [
    {
      name: "HostProperties",
      arity: 0,
      text: `HostProperties == <<${hostProperties.join(", ")}>>`,
    },
    {
      name: "HostTimeZone",
      arity: 1,
      ...(words.has("Temporal") ||
      files.some((file) =>
        file.cachedMeta !== undefined
          ? file.cachedMeta.hasTimeZoneWord
          : /\btimeZone\b/.test(file.sourceFile.text),
      )
        ? defineHostTimeZone(
            getHostIntlDataSync().getHostTimeZones(
              typeof model.steps === "string"
                ? [
                    ...fileTextInputs,
                    {
                      getText: () =>
                        [...model.steps.toString().matchAll(/"((?:[^"\\\n]|\\.)*)"/g)]
                          .map((found) => JSON.stringify(found[1]))
                          .join("\n"),
                    },
                  ]
                : fileTextInputs,
              runtime.realm,
            ),
          )
        : { text: `HostTimeZone(key) == [found |-> "unknown"]` }),
    },
    {
      name: "HostDateFormat",
      arity: 1,
      text:
        runtime.realm.locale === "en-US" &&
        runtime.realm.timeZone === "UTC" &&
        ((words.has("Temporal") && words.has("toLocaleString")) ||
          (words.has("DateTimeFormat") && words.has("format")))
          ? getHostIntlDataSync().getHostDateFormat(words, runtime.realm)
          : `HostDateFormat(key) == [found |-> "unknown"]`,
    },
    {
      name: "HostRealmFact",
      arity: 1,
      text: getHostRealmFacts(runtime.realm),
    },
    {
      name: "HostParseDate",
      arity: 1,
      ...getHostParseDate(fileTextInputs, words, runtime.realm),
    },
    ...intl.definitions,
    ...(words.has("Temporal")
      ? getHostIntlDataSync().getHostCalendars(getJoinedFileText(), words)
      : [
          {
            name: "HostCalendarYear",
            arity: 1,
            text: `HostCalendarYear(key) == [found |-> "unknown"]`,
          },
          {
            name: "HostCalendarMonthDay",
            arity: 1,
            text: `HostCalendarMonthDay(key) == [found |-> "unknown"]`,
          },
        ]),
    {
      name: "HostLocale",
      arity: 1,
      ...getHostLocale(
        fileTextInputs,
        words,
        intl.strings,
        intl.literals,
        runtime.realm,
        getLearnedHostKeys(learnedHost, "locale").map(getUnitsText),
      ),
    },
    {
      name: "HostFileLocation",
      arity: 1,
      code: defineOperator(
        "HostFileLocation",
        ["file"],
        onLine(
          withInnerLines(
            caseOf(
              files
                .map((file, index) => {
                  const location = getHostFileLocation(file, system);
                  return [
                    apply("=", ["file", numeral(fileIds[index])]),
                    location === undefined ? ref("Empty") : codeUnits(location),
                  ] as const;
                })
                .concat(
                  program.agents.flatMap((entry) => {
                    const url = pageUrls.get(entry.source) ?? model.web?.page.url;
                    return entry.kind !== "compiled" || url === undefined
                      ? []
                      : [[apply("=", ["file", numeral(entry.fileId)]), codeUnits(url)] as const];
                  }),
                ),
            ),
            4,
          ),
          2,
        ),
      ),
    },
    {
      name: "HostProcess",
      arity: 1,
      text: getHostProcess(
        files,
        system.getNativePath(system.resolvePath(fileName)),
        system,
        environment,
      ),
    },
    {
      name: "HostBuiltinModule",
      arity: 1,
      text: getHostBuiltinModule(files, fileIds, runtime.realm),
    },
    {
      name: "HostNavigator",
      arity: 1,
      text: getHostNavigator(words, system),
    },
    {
      name: "HostFilePath",
      arity: 1,
      code: defineOperator(
        "HostFilePath",
        ["file"],
        onLine(
          withInnerLines(
            caseOf(
              files.map(
                (file, index) =>
                  [
                    apply("=", ["file", numeral(fileIds[index])]),
                    file.kind === "module"
                      ? codeUnits(system.getNativePath(system.resolvePath(file.path)))
                      : ref("Empty"),
                  ] as const,
              ),
            ),
            4,
          ),
          2,
        ),
      ),
    },
    {
      name: "HostModulePackageJson",
      arity: 1,
      code: defineOperator(
        "HostModulePackageJson",
        ["file"],
        onLine(
          withInnerLines(
            caseOf(
              getTypeModuleManifests(files, system).map(
                (manifest, index) =>
                  [
                    apply("=", ["file", numeral(fileIds[index])]),
                    manifest === undefined ? ref("Empty") : codeUnits(getManifestPath(manifest)),
                  ] as const,
              ),
            ),
            4,
          ),
          2,
        ),
      ),
    },
    {
      name: "HostReactFile",
      arity: 1,
      text: `HostReactFile(file) == file \\in {${files.flatMap((file, index) => (REACT_PATH.test(system.resolvePath(file.path)) ? [fileIds[index]] : [])).join(", ")}}`,
    },
    {
      name: "HostFileIds",
      arity: 0,
      text: `HostFileIds == <<${fileIds.join(", ")}>>`,
    },
    {
      name: "HostEntryFile",
      arity: 0,
      text: "HostEntryFile == HostFileIds[1]",
    },
    {
      name: "HostDefaultStackTraceLimit",
      arity: 1,
      // A script, whose realm lacks the host's Error.stackTraceLimit, has Node's default.
      text: `HostDefaultStackTraceLimit(file) == ${isModule ? -1 : 10}`,
    },
    {
      name: "HostEntryFrames",
      arity: 1,
      text: `HostEntryFrames(isAsync) == ${isWeb ? "<<>>" : getEntryFramesText(files, system)}`,
    },
    {
      name: "RunProgram",
      arity: 1,
      text: runProgram,
    },
    ...(files[0].kind === "module"
      ? [
          { name: "ProgramSetup", arity: 1, text: `ProgramSetup(s) == ${hostImport}` },
          {
            name: "ProgramFinish",
            arity: 1,
            text: `ProgramFinish(p) == IF IsAbrupt(p) THEN ExplainEntry(p, ${fileIds[0]}) ELSE ${isTicking ? `LET q == IF ${isRunningPromiseJobsFirst ? "TRUE" : 'Slots(p.s, Val(p)).state = "pending"'} THEN TickRunPromiseJobs(p.s) ELSE Ok(p.s, Undefined) IN IF IsAbrupt(q) THEN q ELSE LET j == RunJobs(q.s)` : "LET j == RunJobs(p.s)"} IN IF IsAbrupt(j) THEN j ELSE IF Slots(j.s, Val(p)).state = "rejected" THEN ExplainEntry(Abrupt(j.s, Completion("throw", Slots(j.s, Val(p)).result, [kind |-> "module"])), ${fileIds[0]}) ELSE LET u == UnhandledRejection(j.s) IN IF IsAbrupt(u) THEN u ELSE LET t == ${getEnd(`${runTasks}(u.s)`)} IN IF IsAbrupt(t) THEN t ELSE IF Slots(t.s, Val(p)).state = "pending" THEN LET e == ThrowError(t.s, "Error") IN [e EXCEPT !.c.target = [kind |-> "unsettled"]] ELSE t`,
          },
        ]
      : []),
    ...(model.domTables !== undefined
      ? buildDomDefinitions(model.domTables)
      : [{ name: "HostDomOwners", arity: 3, text: "HostDomOwners(kind, fallback, key) == Empty" }]),
    {
      name: "SettleJobs",
      arity: 1,
      text: isQueuing
        ? `SettleJobs(s) == UncaughtThen(${runJobs.replaceAll("p.s", "s")} ${runTasks}(u.s))`
        : "SettleJobs(s) == Ok(s, Undefined)",
    },
    ...(isTicking ? TICK_DEFINITIONS : []),
    ...(isStreaming ? STREAM_DEFINITIONS : []),
    ...(isCompressing
      ? [...ZLIB_DEFINITIONS, ...getOrderDefinitions(getTrackedEnv("UV_THREADPOOL_SIZE"))]
      : []),
    ...(hasUnreadExport ? [UNREAD_DEFINITION] : []),
    ...(isAsserting || isDescribingUnread ? [HOOK_NAME] : []),
    ...(isDescribingUnread ? UNREAD_MEMBER_DEFINITIONS : []),
    ...(isAsserting ? ASSERT_DEFINITIONS : []),
    ...(nodeGlobalNames.length > 0 ? getNodeGlobalsDefinitions(nodeGlobalNames) : []),
    ...(isReadingBlobStream ? [BLOB_DEFINITION] : []),
    ...(hasTimerCustom
      ? getTimerCustomDefinitions(
          fileIds[files.findIndex((file) => file.path === TIMERS_PROMISES_MODULE)] ?? 0,
        )
      : []),
    ...(program.evals === undefined && !isRunningAgents && !isWeb ? [] : [LEARN_EVAL]),
    ...(program.evals === undefined ? [] : getEvalDefinitions(program.evals, learnedCode, isWeb)),
    ...(isRunningAgents || isWeb
      ? getAgentDefinitions(
          model.web === undefined
            ? program.agents
            : getInlineEntries(model.web.page, program.agents, learnedCode),
          learnedCode,
          isWeb,
        )
      : []),
    ...(model.web === undefined ? [] : getPageDefinitions(model.web.page, program.agents)),
    ...(isClockCompared ? CLOCK_LOOKUPS : []),
    ...(isMeetingUntakenTime ? NANOSECOND_DEFINITIONS : []),
    {
      name: "CallBuiltin",
      arity: 6,
      text: getCallBuiltin(
        "CallBuiltin",
        [
          ...runtime.families.filter((family) => !leftOut.has(family.group)),
          ...(model.web?.families ?? []).map((name) => ({ name, group: "web" })),
        ],
        LOCALE_METHODS,
        [
          ...(isCompressing ? [ZLIB_BUILTINS] : []),
          ...(isStreaming ? [STREAM_BUILTINS] : []),
          ...(nodeGlobalNames.length > 0 ? [NODE_GLOBALS_BUILTINS] : []),
          ...(hasTimerCustom ? [TIMER_CUSTOM_BUILTINS] : []),
          ...(files.some((file) => file.path === URL_MODULE) ? [URL_BUILTINS] : []),
          ...(isTicking ? [TICK_BUILTINS] : []),
          ...(isAsserting ? [ASSERT_BUILTINS] : []),
          ...(isDescribingUnread ? [UNREAD_MEMBER_BUILTINS] : []),
        ],
        isClockCompared ? CLOCK_BUILTINS : new Map(),
      ),
    },
  ];
  const store = getCodeStore();
  let referenceTrees: CodeDefinition[] | undefined;
  if (globalThis.process?.env.TLA_TS_CODE_TREES !== undefined) {
    store.materializeDeferredPrefix();
    referenceTrees = [...program.definitions, ...hostDefinitions].map(
      (definition): CodeDefinition =>
        definition.code === undefined
          ? definition
          : {
              name: definition.name,
              arity: definition.arity,
              tree: materializeDefinition(store, definition.code),
            },
    );
  }
  const suspendPrefixHint =
    referenceTrees === undefined &&
    program.prefixKey !== undefined &&
    program.prefixDefCount !== undefined &&
    program.prefixDefCount > 100 &&
    suspendingCalls.size === 0
      ? { key: program.prefixKey, defCount: program.prefixDefCount }
      : undefined;
  const suspension = suspendDefinitions(
    [...program.definitions, ...hostDefinitions],
    runtime.resumableSteps,
    program.loopNames,
    suspendingCalls,
    suspendPrefixHint,
  );
  const suspended = suspension.definitions;
  const getDefinitionFiles = () =>
    new Map(
      program.definitions.map((definition, index) => [
        definition.name,
        program.definitionFiles[index],
      ]),
    );
  const getTooLong = (
    count: string,
    definitionFiles: ReadonlyMap<string, number>,
    measured: readonly CodeDefinition[],
    sizes: readonly number[],
  ) => {
    const fileSizes = files.map(() => 0);
    for (const [index, definition] of measured.entries()) {
      const file = definitionFiles.get(definition.name) ?? 0;
      if (file > 0) fileSizes[file - 1] += sizes[index];
    }
    const largest = files
      .map((file, index) => ({ path: file.path, size: fileSizes[index] }))
      .filter((file) => file.size > 0)
      .sort((left, right) => right.size - left.size)
      .slice(0, 10);
    return new TlaTypeScriptError(
      `tla-ts can't check a program whose TLA+ spec has more than ${mostCharacters} characters${heapMb === undefined ? "" : ` with Node's heap of ${heapMb} MB`}: this program's has ${count}, which a check would parse and run past the heap.${heapMb === undefined ? "" : " Node's --max-old-space-size flag gives it a larger heap."} Its largest files by characters are ${largest.map((file) => `${file.path} (${file.size})`).join(", ")}`,
    );
  };
  if (store.size * CHARACTERS_PER_NODE > mostCharacters) {
    store.materializeDeferredPrefix();
    const leastLengths = getLeastLengths(suspended);
    const least = leastLengths.reduce((total, size) => total + size, -1);
    if (least > mostCharacters) {
      throw getTooLong(`more than ${least - 1}`, getDefinitionFiles(), suspended, leastLengths);
    }
  }
  const fileByTextId = new Int32Array(store.texts.length);
  let fallbackFileNumbers: Map<string, number> | undefined;
  {
    const programDefs = program.definitions;
    const programDefFiles = program.definitionFiles;
    const pKey = program.prefixKey;
    const pDefCount = program.prefixDefCount;
    const pTextCount = program.prefixTextCount;
    const pMask = program.prefixFileMask;
    let startIndex = 0;
    if (
      pKey !== undefined &&
      pDefCount !== undefined &&
      pTextCount !== undefined &&
      pMask !== undefined &&
      pDefCount > 100 &&
      pDefCount <= programDefs.length &&
      pTextCount <= fileByTextId.length
    ) {
      let sig = pKey;
      const mKeys = compiled.moduleKeys;
      for (let fi = 0; fi < pMask.length; fi++) {
        if (pMask[fi] === 1) sig += `\0${fi}:${mKeys[fi]}`;
      }
      const cached = prefixFileByTextIdCache.get(sig);
      if (
        cached !== undefined &&
        cached.prefixDefCount === pDefCount &&
        cached.prefixTextCount === pTextCount
      ) {
        fileByTextId.set(cached.fileByTextId, 0);
        if (cached.fallback !== undefined) fallbackFileNumbers = new Map(cached.fallback);
        startIndex = pDefCount;
      } else {
        const prefixBuf = new Int32Array(pTextCount);
        let prefixFallback: Map<string, number> | undefined;
        let ok = true;
        for (let index = 0; index < pDefCount; index++) {
          const definition = programDefs[index];
          const file = programDefFiles[index];
          if (definition.code !== undefined) {
            const id = store.names[definition.code];
            if (store.texts[id] === definition.name) {
              fileByTextId[id] = file;
              if (id < pTextCount) prefixBuf[id] = file;
              else ok = false;
            }
          } else {
            prefixFallback ??= new Map();
            prefixFallback.set(definition.name, file);
            fallbackFileNumbers ??= new Map();
            fallbackFileNumbers.set(definition.name, file);
          }
        }
        if (ok) {
          if (prefixFileByTextIdCache.size >= 8) {
            const oldest = prefixFileByTextIdCache.keys().next().value;
            if (oldest !== undefined) prefixFileByTextIdCache.delete(oldest);
          }
          prefixFileByTextIdCache.set(sig, {
            prefixDefCount: pDefCount,
            prefixTextCount: pTextCount,
            fileByTextId: prefixBuf,
            fallback: prefixFallback,
          });
        }
        startIndex = pDefCount;
      }
    }
    const storeNames = store.names;
    const storeTexts = store.texts;
    for (let index = startIndex; index < programDefs.length; index++) {
      const definition = programDefs[index];
      const file = programDefFiles[index];
      if (definition.code !== undefined) {
        const id = storeNames[definition.code];
        if (storeTexts[id] === definition.name) fileByTextId[id] = file;
      } else {
        fallbackFileNumbers ??= new Map();
        fallbackFileNumbers.set(definition.name, file);
      }
    }
  }
  const collectedNames: CollectedNames | undefined =
    referenceTrees === undefined ? { list: [], add: () => {} } : undefined;
  const compactPrefixHint: CompactPrefixHint | undefined =
    referenceTrees === undefined &&
    program.prefixKey !== undefined &&
    program.prefixStoreSize !== undefined &&
    program.prefixOperandSize !== undefined &&
    program.prefixTextCount !== undefined &&
    suspension.prefixDefCount > 100 &&
    suspendingCalls.size === 0
      ? {
          key: program.prefixKey,
          defCount: suspension.prefixDefCount,
          storeSize: program.prefixStoreSize,
          operandSize: program.prefixOperandSize,
          textCount: program.prefixTextCount,
        }
      : undefined;
  const compactUnitsBaseTextId = store.texts.length;
  const named = compactCode(
    suspended,
    { isRowsMoved: referenceTrees !== undefined },
    collectedNames,
    compactPrefixHint,
  );
  const bound =
    collectedNames?.lengthUpperBound !== undefined &&
    collectedNames.lengthUpperBound <= mostCharacters
      ? collectedNames.lengthUpperBound
      : getStoredLengthUpperBound(
          store,
          named.map((item) => item.definition),
          mostCharacters,
        );
  if (bound > mostCharacters) {
    const definitions = named.map((item) => item.definition);
    const sizes = definitions.map(
      (definition) =>
        1 +
        (definition.code === undefined
          ? (definition.text ?? "").length
          : getStoredCodeLength(definition.code)),
    );
    const length = sizes.reduce((total, size) => total + size, -1);
    if (length > mostCharacters) {
      const definitionFiles = getDefinitionFiles();
      const hostNames = new Set(hostDefinitions.map((definition) => definition.name));
      for (const item of named) {
        const file = definitionFiles.get(item.definition.name) ?? 0;
        if (file === 0) continue;
        if (item.readIdsBuf !== undefined) {
          const rStart = item.readStart ?? 0;
          const rEnd = item.readEnd ?? rStart;
          for (let readIndex = rStart; readIndex < rEnd; readIndex++) {
            const read = store.texts[item.readIdsBuf[readIndex]];
            if (!definitionFiles.has(read) && !hostNames.has(read)) definitionFiles.set(read, file);
          }
        } else if (item.readTextIds !== undefined) {
          for (let readIndex = 0; readIndex < item.readTextIds.length; readIndex++) {
            const read = store.texts[item.readTextIds[readIndex]];
            if (!definitionFiles.has(read) && !hostNames.has(read)) definitionFiles.set(read, file);
          }
        } else {
          for (const read of item.reads) {
            if (!definitionFiles.has(read) && !hostNames.has(read)) definitionFiles.set(read, file);
          }
        }
      }
      throw getTooLong(String(length), definitionFiles, definitions, sizes);
    }
  }
  const givenSteps =
    precomputedSteps ??
    (isRunningAgents
      ? model.agentSteps
      : typeof model.steps === "string"
        ? model.steps
        : model.steps(files, fileIds));
  if (givenSteps === undefined) {
    throw new TlaTypeScriptError("tla-ts can't run test262's agents without their steps");
  }
  const steps = isZlibLoaded ? getOrderedSteps(givenSteps, isCompressing) : givenSteps;
  const textCount = store.texts.length;
  const seenDefBits = new Uint32Array((textCount + 31) >>> 5);
  let runtimeNameBits: Uint32Array | undefined;
  const ensureRuntimeNameBits = (): Uint32Array => {
    if (runtimeNameBits !== undefined) return runtimeNameBits;
    const bits = new Uint32Array((textCount + 31) >>> 5);
    const textIds = store.textIds;
    for (const rn of runtime.names) {
      const id = textIds.get(rn);
      if (id !== undefined && id < textCount) {
        bits[id >>> 5] |= 1 << (id & 31);
      }
    }
    runtimeNameBits = bits;
    return bits;
  };
  const seenDefFallback = new Set<string>();
  let twice: string | undefined;
  const dupSnap = collectedNames?.prefixSnap;
  const dupTotalUnits = collectedNames?.totalUnitsCount;
  const dupKeptPrefix = collectedNames?.keptPrefixCount;
  if (
    dupSnap !== undefined &&
    dupSnap.prefixTextCount <= textCount &&
    dupTotalUnits !== undefined &&
    dupKeptPrefix !== undefined &&
    dupKeptPrefix > 100 &&
    dupTotalUnits + dupKeptPrefix <= named.length
  ) {
    if (dupSnap.keptPrefixSeenBits === undefined) {
      const pBits = new Uint32Array((dupSnap.prefixTextCount + 31) >>> 5);
      const pFallback: string[] = [];
      const pFallbackSet = new Set<string>();
      let pDup: string | null = null;
      const kp = dupSnap.keptPrefix;
      for (let i = 0; i < kp.length; i++) {
        const def = kp[i].definition;
        const name = def.name;
        const id = def.code !== undefined ? store.names[def.code] : store.textIds.get(name);
        if (id !== undefined && id < dupSnap.prefixTextCount) {
          const word = id >>> 5;
          const bit = 1 << (id & 31);
          if ((pBits[word] & bit) !== 0) {
            pDup = name;
            break;
          }
          pBits[word] |= bit;
        } else {
          if (pFallbackSet.has(name)) {
            pDup = name;
            break;
          }
          pFallbackSet.add(name);
          pFallback.push(name);
        }
      }
      dupSnap.keptPrefixSeenBits = pBits;
      dupSnap.keptPrefixSeenFallback = pFallback;
      dupSnap.keptPrefixDupName = pDup;
    }
    if (dupSnap.keptPrefixDupName !== null && dupSnap.keptPrefixDupName !== undefined) {
      twice = dupSnap.keptPrefixDupName;
    } else {
      let rtConflict = dupSnap.keptPrefixRuntimeConflictCache.get(runtime.names);
      if (rtConflict === undefined) {
        rtConflict = null;
        const kp = dupSnap.keptPrefix;
        const runtimeNames = runtime.names;
        const rtBits = ensureRuntimeNameBits();
        for (let i = 0; i < kp.length; i++) {
          const def = kp[i].definition;
          if (def.code !== undefined) {
            const id = store.names[def.code];
            if ((rtBits[id >>> 5] & (1 << (id & 31))) !== 0) {
              rtConflict = def.name;
              break;
            }
          } else if (runtimeNames.has(def.name)) {
            rtConflict = def.name;
            break;
          }
        }
        dupSnap.keptPrefixRuntimeConflictCache.set(runtimeNames, rtConflict);
      }
      if (rtConflict !== null) {
        twice = rtConflict;
      } else {
        const runtimeNames = runtime.names;
        const storeNames = store.names;
        const storeTextIds = store.textIds;
        const tailCount = named.length - dupKeptPrefix;
        const rtBits =
          runtimeNameBits !== undefined || tailCount > 512 ? ensureRuntimeNameBits() : undefined;
        seenDefBits.set(dupSnap.keptPrefixSeenBits, 0);
        const pFallback = dupSnap.keptPrefixSeenFallback!;
        for (let i = 0; i < pFallback.length; i++) seenDefFallback.add(pFallback[i]);
        for (let index = 0; index < dupTotalUnits; index++) {
          const definition = named[index].definition;
          if (definition.code !== undefined) {
            const id = storeNames[definition.code];
            const word = id >>> 5;
            const bit = 1 << (id & 31);
            if (
              rtBits !== undefined
                ? ((seenDefBits[word] | rtBits[word]) & bit) !== 0
                : (seenDefBits[word] & bit) !== 0 || runtimeNames.has(definition.name)
            ) {
              twice = definition.name;
              break;
            }
            seenDefBits[word] |= bit;
          } else {
            const name = definition.name;
            const id = storeTextIds.get(name);
            if (id !== undefined) {
              const word = id >>> 5;
              const bit = 1 << (id & 31);
              if (
                rtBits !== undefined
                  ? ((seenDefBits[word] | rtBits[word]) & bit) !== 0
                  : (seenDefBits[word] & bit) !== 0 || runtimeNames.has(name)
              ) {
                twice = name;
                break;
              }
              seenDefBits[word] |= bit;
            } else {
              if (seenDefFallback.has(name) || runtimeNames.has(name)) {
                twice = name;
                break;
              }
              seenDefFallback.add(name);
            }
          }
        }
        if (twice === undefined) {
          for (let index = dupTotalUnits + dupKeptPrefix; index < named.length; index++) {
            const definition = named[index].definition;
            if (definition.code !== undefined) {
              const id = storeNames[definition.code];
              const word = id >>> 5;
              const bit = 1 << (id & 31);
              if (
                rtBits !== undefined
                  ? ((seenDefBits[word] | rtBits[word]) & bit) !== 0
                  : (seenDefBits[word] & bit) !== 0 || runtimeNames.has(definition.name)
              ) {
                twice = definition.name;
                break;
              }
              seenDefBits[word] |= bit;
            } else {
              const name = definition.name;
              const id = storeTextIds.get(name);
              if (id !== undefined) {
                const word = id >>> 5;
                const bit = 1 << (id & 31);
                if (
                  rtBits !== undefined
                    ? ((seenDefBits[word] | rtBits[word]) & bit) !== 0
                    : (seenDefBits[word] & bit) !== 0 || runtimeNames.has(name)
                ) {
                  twice = name;
                  break;
                }
                seenDefBits[word] |= bit;
              } else {
                if (seenDefFallback.has(name) || runtimeNames.has(name)) {
                  twice = name;
                  break;
                }
                seenDefFallback.add(name);
              }
            }
          }
        }
      }
    }
  } else {
    const runtimeNames = runtime.names;
    const storeNames = store.names;
    const storeTextIds = store.textIds;
    const rtBits = ensureRuntimeNameBits();
    for (let index = 0; index < named.length; index++) {
      const definition = named[index].definition;
      if (definition.code !== undefined) {
        const id = storeNames[definition.code];
        const word = id >>> 5;
        const bit = 1 << (id & 31);
        if (((seenDefBits[word] | rtBits[word]) & bit) !== 0) {
          twice = definition.name;
          break;
        }
        seenDefBits[word] |= bit;
      } else {
        const name = definition.name;
        const id = storeTextIds.get(name);
        if (id !== undefined) {
          const word = id >>> 5;
          const bit = 1 << (id & 31);
          if (((seenDefBits[word] | rtBits[word]) & bit) !== 0) {
            twice = name;
            break;
          }
          seenDefBits[word] |= bit;
        } else {
          if (seenDefFallback.has(name) || runtimeNames.has(name)) {
            twice = name;
            break;
          }
          seenDefFallback.add(name);
        }
      }
    }
  }
  const hasSeenDef = (name: string) => {
    const id = store.textIds.get(name);
    if (id !== undefined) return (seenDefBits[id >>> 5] & (1 << (id & 31))) !== 0;
    return seenDefFallback.has(name);
  };
  const markSeenDef = (name: string) => {
    const id = store.textIds.get(name);
    if (id !== undefined) seenDefBits[id >>> 5] |= 1 << (id & 31);
    else seenDefFallback.add(name);
  };
  const cachedStepsAnalysis = getCachedStepsAnalysis(steps);
  if (twice === undefined) {
    const defNames = cachedStepsAnalysis.defNames;
    for (let i = 0; i < defNames.length; i++) {
      const name = defNames[i];
      if (hasSeenDef(name) || runtime.names.has(name)) {
        twice = name;
        break;
      }
      markSeenDef(name);
    }
  }
  if (twice !== undefined) {
    throw new TlaTakenNameError(twice, "the program's spec defines twice or its runtime declares");
  }
  const stepDefinitions = cachedStepsAnalysis.stepDefinitions;
  const rebound = cachedStepsAnalysis.bindings.find(
    (binding) =>
      runtime.names.has(binding.name) ||
      (hasSeenDef(binding.name) && !stepDefinitions.has(binding.name)) ||
      (stepDefinitions.get(binding.name) ?? Infinity) < binding.index,
  )?.name;
  if (rebound !== undefined) {
    throw new TlaTakenNameError(rebound, "the program's spec binds again after it defines it");
  }
  let rawViewNames: string[];
  if (collectedNames !== undefined) {
    forEachTextName(`${steps}\n${model.reads ?? ""}\n${ROOT}\n${config}`, collectedNames.add);
    rawViewNames = collectedNames.list;
  } else {
    const names = new Set<string>();
    const addName = (name: string) => names.add(name);
    for (const item of named) for (const name of item.names) addName(name);
    forEachTextName(`${steps}\n${model.reads ?? ""}\n${ROOT}\n${config}`, addName);
    rawViewNames = [...names];
  }
  const viewNames: string[] = [];
  const prefixSnapForView = collectedNames?.prefixSnap;
  const prefixCollectedCount = collectedNames?.prefixCollectedCount ?? 0;
  if (
    prefixSnapForView !== undefined &&
    prefixCollectedCount > 0 &&
    prefixCollectedCount <= rawViewNames.length
  ) {
    let cachedPrefixView = prefixSnapForView.runtimeViewCache.get(runtime.names);
    if (cachedPrefixView === undefined) {
      const hits: string[] = [];
      for (let i = 0; i < prefixCollectedCount; i++) {
        const name = rawViewNames[i];
        if (runtime.names.has(name)) hits.push(name);
      }
      cachedPrefixView = hits;
      prefixSnapForView.runtimeViewCache.set(runtime.names, cachedPrefixView);
    }
    for (let i = 0; i < cachedPrefixView.length; i++) viewNames.push(cachedPrefixView[i]);
    for (let i = prefixCollectedCount; i < rawViewNames.length; i++) {
      const name = rawViewNames[i];
      if (runtime.names.has(name)) viewNames.push(name);
    }
  } else {
    for (let i = 0; i < rawViewNames.length; i++) {
      const name = rawViewNames[i];
      if (runtime.names.has(name)) viewNames.push(name);
    }
  }
  const view = runtime.getView(
    viewNames,
    leaves.map((leaf) => leaf.name),
  );
  const viewed = isWeb
    ? new Set(view.module.definitions.map((definition) => definition.name))
    : new Set<string>();
  let stubs: typeof leaves;
  if (leaves.length === 0) {
    stubs = [];
  } else {
    const leafNames = new Set<string>();
    for (let i = 0; i < leaves.length; i++) leafNames.add(leaves[i].name);
    const viewedLeafNames = new Set<string>();
    const viewDefs = view.module.definitions;
    for (let i = 0; i < viewDefs.length; i++) {
      const name = viewDefs[i].name;
      if (leafNames.has(name)) {
        viewedLeafNames.add(name);
        if (viewedLeafNames.size === leafNames.size) break;
      }
    }
    stubs = leaves.filter((leaf) => viewedLeafNames.has(leaf.name));
  }
  const moduleBlocks = getModuleBlocks(files, compiled.moduleKeys, program.prefixFileMask);
  const fileCount = files.length;
  const glueBlock = moduleBlocks.length;
  let totalRankedFiles = 0;
  for (let blockIndex = 0; blockIndex < moduleBlocks.length; blockIndex++) {
    totalRankedFiles += moduleBlocks[blockIndex].length;
  }
  const blockByFile = new Int32Array(fileCount + 1);
  const positionByFile = new Int32Array(fileCount + 1);
  blockByFile.fill(glueBlock);
  positionByFile.fill(totalRankedFiles);
  let rankedPosition = 0;
  for (let blockIndex = 0; blockIndex < moduleBlocks.length; blockIndex++) {
    const block = moduleBlocks[blockIndex];
    for (let fileIndex = 0; fileIndex < block.length; fileIndex++) {
      const fileNumber = block[fileIndex] + 1;
      if (fileNumber <= fileCount) {
        blockByFile[fileNumber] = blockIndex;
        positionByFile[fileNumber] = rankedPosition;
      }
      rankedPosition++;
    }
  }
  const fillStoredRanks = (
    items: readonly NamedDefinition[],
    blocks: Int32Array,
    rankPositions: Int32Array,
  ) => {
    for (let index = 0; index < items.length; index++) {
      const definition = items[index].definition;
      let file = 0;
      if (definition.code !== undefined) {
        const id = store.names[definition.code];
        if (id < fileByTextId.length) file = fileByTextId[id];
      } else {
        const id = store.textIds.get(definition.name);
        if (id !== undefined && id < fileByTextId.length) file = fileByTextId[id];
        if (file === 0 && fallbackFileNumbers !== undefined) {
          file = fallbackFileNumbers.get(definition.name) ?? 0;
        }
      }
      blocks[index] = blockByFile[file];
      rankPositions[index] = positionByFile[file];
    }
  };
  const hostLearn = isHostLearned
    ? `ProgramHostLearn(key) == Assert(FALSE, "tla-ts can't learn more than ${MOST_LEARNED_HOST_KEYS} answers of the host's Intl as the program runs")`
    : `ProgramHostLearn(key) == [found |-> "unknown"]`;
  const codeArgs = model.extensions?.includes("ESCanonical") ? suspension.codeArgs : undefined;
  const getParts = <Tree>(
    blocks: readonly DefinitionBlock[],
    getTree: ((definition: CodeDefinition) => Tree | undefined) | undefined,
  ) => {
    const assumptions = model.assumptions ?? [];
    let total =
      2 +
      program.bases.length +
      stubs.length +
      1 +
      assumptions.length +
      1 +
      (codeArgs === undefined ? 0 : 1) +
      2;
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
      const block = blocks[blockIndex];
      total += block.sorted.length + block.recursive.size;
    }
    // eslint-disable-next-line unicorn/no-new-array
    const out = new Array<string | Tree>(total);
    let cursor = 0;
    out[cursor++] = "---- MODULE ProgramCode ----";
    out[cursor++] = `EXTENDS ${["ESRuntime", ...(model.extensions ?? [])].join(", ")}`;
    for (let i = 0; i < program.bases.length; i++) out[cursor++] = program.bases[i];
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
      const block = blocks[blockIndex];
      const sorted = block.sorted;
      if (block.recursive.size > 0) {
        const recursive = block.recursive;
        for (let i = 0; i < sorted.length; i++) {
          const definition = sorted[i];
          if (recursive.has(definition.name)) {
            let params = "";
            for (let arg = 0; arg < definition.arity; arg++) {
              params += arg === 0 ? "_" : ", _";
            }
            out[cursor++] = `RECURSIVE ${definition.name}(${params})`;
          }
        }
      }
      if (getTree === undefined) {
        for (let i = 0; i < sorted.length; i++) {
          const definition = sorted[i];
          out[cursor++] = (definition.code as Tree | undefined) ?? definition.text ?? "";
        }
      } else {
        for (let i = 0; i < sorted.length; i++) {
          const definition = sorted[i];
          out[cursor++] = getTree(definition) ?? definition.text ?? "";
        }
      }
    }
    for (let i = 0; i < stubs.length; i++) {
      const stub = stubs[i];
      out[cursor++] =
        `Stub${stub.name}(${Array.from({ length: stub.arity }, (_value, index) => `p${index + 1}`).join(", ")}) == Assert(FALSE, "tla-ts can't run ${stub.name}, which this program's spec leaves out of JS.tla")`;
    }
    out[cursor++] = steps;
    for (let i = 0; i < assumptions.length; i++) out[cursor++] = assumptions[i];
    out[cursor++] = hostLearn;
    if (codeArgs !== undefined) out[cursor++] = codeArgs;
    out[cursor++] = "====";
    out[cursor++] = "";
    out.length = cursor;
    return out;
  };
  let prefixBlockCount = 0;
  if (
    referenceTrees === undefined &&
    program.prefixKey !== undefined &&
    program.prefixDefCount !== undefined &&
    program.prefixDefCount > 100 &&
    program.prefixFileMask !== undefined &&
    suspendingCalls.size === 0 &&
    collectedNames?.promotedCount === 0
  ) {
    while (prefixBlockCount < moduleBlocks.length) {
      const blockFiles = moduleBlocks[prefixBlockCount];
      let allPrefix = true;
      for (let i = 0; i < blockFiles.length; i++) {
        if (program.prefixFileMask[blockFiles[i]] !== 1) {
          allPrefix = false;
          break;
        }
      }
      if (!allPrefix) break;
      prefixBlockCount++;
    }
  }
  const defBlocksHint: DefBlocksPrefixHint | undefined =
    prefixBlockCount > 0 &&
    program.prefixKey !== undefined &&
    collectedNames?.prefixUnitsCount !== undefined &&
    collectedNames.totalUnitsCount !== undefined &&
    collectedNames.keptPrefixCount !== undefined
      ? {
          key: program.prefixKey,
          prefixBlockCount,
          prefixUnitsCount: collectedNames.prefixUnitsCount,
          totalUnitsCount: collectedNames.totalUnitsCount,
          keptPrefixCount: collectedNames.keptPrefixCount,
        }
      : undefined;
  const definitionBlocks = getDefinitionBlocks(
    named,
    moduleBlocks.length,
    fillStoredRanks,
    defBlocksHint,
  );
  const parts = getParts<CodeNode>(definitionBlocks, undefined);
  let layoutPrefixHint:
    | {
        key: string;
        startPart: number;
        endPart: number;
        textCount: number;
        unitsBaseTextId: number;
        storeSize: number;
      }
    | undefined;
  if (
    prefixBlockCount > 0 &&
    program.prefixKey !== undefined &&
    program.prefixTextCount !== undefined &&
    program.prefixStoreSize !== undefined
  ) {
    const startPart = 2 + program.bases.length;
    let endPart = startPart;
    for (let b = 0; b < prefixBlockCount; b++) {
      endPart += definitionBlocks[b].sorted.length + definitionBlocks[b].recursive.size;
    }
    if (endPart > startPart + 100) {
      layoutPrefixHint = {
        key: program.prefixKey,
        startPart,
        endPart,
        textCount: program.prefixTextCount,
        unitsBaseTextId: compactUnitsBaseTextId,
        storeSize: program.prefixStoreSize,
      };
    }
  }
  const diskCacheEnabled = isDiskUnitCacheEnabled();
  const code = layOutProgramCode(
    parts,
    programImageKey,
    layoutPrefixHint,
    programImageKey === undefined || !diskCacheEnabled,
  );
  const laidOut = code.laidOut;
  if (referenceTrees !== undefined) {
    const reference = compact(
      suspendDefinitions(referenceTrees, runtime.resumableSteps, program.loopNames, suspendingCalls)
        .definitions,
    );
    const referenceFileNumbers = getDefinitionFiles();
    const fillReferenceRanks = (
      items: readonly NamedDefinition[],
      blocks: Int32Array,
      rankPositions: Int32Array,
    ) => {
      for (let index = 0; index < items.length; index++) {
        const file = referenceFileNumbers.get(items[index].definition.name) ?? 0;
        blocks[index] = blockByFile[file];
        rankPositions[index] = positionByFile[file];
      }
    };
    checkReferenceLayout(
      laidOut,
      layOutModule(
        "ProgramCode",
        getParts(
          getDefinitionBlocks(reference, moduleBlocks.length, fillReferenceRanks),
          (definition) => definition.tree,
        ),
      ),
      named,
      reference,
    );
  }
  const finalConfig = [
    config,
    ...stubs.map((stub) => `CONSTANT ${stub.name} <- Stub${stub.name}`),
    ...(model.typeChecks === undefined ? [] : TYPE_CHECK_REPLACEMENTS)
      .filter((name) => view.module.definitions.some((definition) => definition.name === name))
      .map((name) => `CONSTANT ${name} <- Checked${name}`),
    ...(isTicking ? [TICK_CONFIG] : []),
    ...(isMeetingUntakenTime ? [NANOSECOND_CONFIG] : []),
    ...(isCompressing ? [ZLIB_CONFIG] : []),
    ...(hasUnreadExport ? [UNREAD_CONFIG] : []),
    ...(isDescribingUnread ? UNREAD_MEMBER_CONFIG : []),
    ...(isAsserting ? [ASSERT_CONFIG] : []),
    ...(isZlibLoaded && steps.includes(`\n${ORDER_VIEW} == `) ? [`VIEW ${ORDER_VIEW}`] : []),
    ...(codeArgs === undefined ? [] : ["CONSTANT CodeArgs <- ProgramCodeArgs"]),
    ...(program.evals === undefined
      ? []
      : [
          "CONSTANT PerformEval <- EvalPerform",
          "CONSTANT CreateDynamicFunction <- DynamicFunctionCreate",
        ]),
    ...(isWeb
      ? [
          ...(model.web?.config ?? []),
          "CONSTANT WebRunScript <- PageRunScript",
          "CONSTANT WebIsTimed <- PageIsTimed",
          ...(model.web !== undefined && isPageTimed(model.web.page)
            ? ["CONSTANT WebPlaces <- PagePlaces"]
            : []),
          "CONSTANT WebIsBroken <- PageIsBroken",
          "CONSTANT EvalScript <- PageEvalScript",
          "CONSTANT WebParseModule <- PageParseModule",
          ...(model.web?.page.randomSeed === undefined || !viewed.has("RandomCall")
            ? []
            : ["CONSTANT RandomCall <- WebRandom"]),
          "CONSTANT HostLoadModuleFrom <- WebLoadImported",
          ...(viewed.has("HostExecuteModule")
            ? [
                "CONSTANT HostInitializeEnvironment <- WasmLinkModule",
                "CONSTANT HostExecuteModule <- WasmRunModule",
              ]
            : []),
          ...(viewed.has("ImportMeta") ? ["CONSTANT ImportMeta <- WebImportMeta"] : []),
          ...(viewed.has("HostResizeArrayBuffer")
            ? ["CONSTANT HostResizeArrayBuffer <- WasmResize"]
            : []),
          "CONSTANT WebResource <- PageResource",
          "CONSTANT WebServed <- PageServed",
          ...(model.web?.page.server === undefined
            ? []
            : ["CONSTANT WebAnswer <- PageAnswer", "CONSTANT WebAddressSpace <- PageAddressSpace"]),
          "CONSTANT BottomFrames <- WebBottomFrames",
          ...(viewed.has("CallDepthLimit") ? ["CONSTANT CallDepthLimit <- WebCallDepth"] : []),
          "CONSTANT WalkUnshown <- WebWalkUnshown",
          "CONSTANT UnknownLocation <- WebUnknownLocation",
          ...(viewed.has("TraceAt") ? ["CONSTANT WebTraceAt <- TraceAt"] : []),
          "CONSTANT UnknownStackName <- WebUnknownStackName",
          ...(viewed.has("StackHeader") ? ["CONSTANT StackHeader <- WebStackHeader"] : []),
        ]
      : []),
    "",
  ].join("\n");
  let missEntryCache: JsTlaEntryCacheInfo | undefined;
  const isReadingEnvironment = environment.isListed || environment.names.length > 0;
  if (
    programImageKey !== undefined &&
    !isReadingEnvironment &&
    code.programCode.layout !== undefined
  ) {
    const savedEnvReads = [...recordedEnvReads.entries()];
    const stringModule = code.laidOut.stringModule;
    let stringModuleBytes: Uint8Array | undefined;
    let extraDefLines: Int32Array | undefined;
    let extraUnitLines: Int32Array | undefined;
    let extraDefNames: string[] | undefined;
    if (diskCacheEnabled) {
      const encodedStringGraph = encodeGraph(stringModule);
      const converted = convertStreamToBinary(
        encodedStringGraph.stream,
        encodedStringGraph.tables[3],
        encodedStringGraph.tables[5],
      );
      const binaryTables = encodedStringGraph.tables.slice() as typeof encodedStringGraph.tables;
      if (converted.starts !== undefined) binaryTables[3] = converted.starts;
      if (converted.lazyStarts !== undefined) binaryTables[5] = converted.lazyStarts;
      const headerBytes = new TextEncoder().encode(
        JSON.stringify({
          tables: binaryTables,
          stream: "",
          ...(encodedStringGraph.bytes === undefined ? {} : { bytes: encodedStringGraph.bytes }),
        }),
      );
      stringModuleBytes = new Uint8Array(4 + headerBytes.byteLength + converted.bytes.byteLength);
      new DataView(stringModuleBytes.buffer).setInt32(0, headerBytes.byteLength, true);
      stringModuleBytes.set(headerBytes, 4);
      stringModuleBytes.set(converted.bytes, 4 + headerBytes.byteLength);
      const smDefs = stringModule.definitions;
      extraDefLines = new Int32Array(smDefs.length);
      // eslint-disable-next-line unicorn/no-new-array
      extraDefNames = new Array<string>(smDefs.length);
      for (let i = 0; i < smDefs.length; i++) {
        extraDefLines[i] = smDefs[i].location.line;
        extraDefNames[i] = smDefs[i].name;
      }
      const smUnits = stringModule.units;
      extraUnitLines = new Int32Array(smUnits.length);
      for (let i = 0; i < smUnits.length; i++) {
        extraUnitLines[i] = getModuleUnitLocation(smUnits[i]).line;
      }
    }
    saveCompiledProgramImage(programImageKey, {
      rows: code.programCode.layout.rows,
      parts: code.programCode.layout.parts,
      shipped: code.programCode.layout.shipped,
      texts: code.laidOut.texts,
      codeLength: laidOut.length,
      config: finalConfig,
      viewNames,
      leafNames: leaves.map((leaf) => leaf.name),
      regions: program.regions,
      envReads: savedEnvReads,
      stringModuleBytes,
      stringModule: diskCacheEnabled ? undefined : stringModule,
      extraDefLines,
      extraUnitLines,
      extraDefNames,
    });
    const hasProc = hasProcessWordInFiles(files);
    const resolvedEntry = system.getNativePath(system.resolvePath(fileName));
    missEntryCache = {
      programImageKey,
      hasProcessWord: hasProc,
      hostProcessKey: getHostProcessKeyFromHost(
        hasProc ? system.getProcess() : undefined,
        resolvedEntry,
      ),
      navigatorKey: JSON.stringify(system.getNavigator() ?? null),
      envReads: savedEnvReads,
    };
  }
  installCodeStore();
  return {
    name: "Program",
    source: getRoot(model.web === undefined ? [] : (model.extensions ?? [])),
    config: finalConfig,
    orderView: getOrderView(finalConfig),
    regions: program.regions,
    loadModule: code.loadModule,
    codeLength: laidOut.length,
    preparedModules: [
      ...runtime.modules,
      view,
      Object.assign(code.programCode, { pushingLoops: program.pushingLoops }),
    ],
    typelessModules: compiled.typelessModules,
    serviceFiles,
    notes,
    learnKeys: (keys) =>
      compileToJsTla(source, fileName, runtime, {
        isModule,
        model,
        system,
        isEnvironmentLearned: options.isEnvironmentLearned,
        learned: [
          ...learned,
          ...keys.filter((key) => key === undefined || !isHostKey(key)).map(getLearnedSource),
        ],
        learnedHost: [
          ...(options.learnedHost ?? []),
          ...new Map(
            keys.flatMap((key): [string, Value][] =>
              key !== undefined && isHostKey(key) ? [[formatValue(key), key]] : [],
            ),
          ).values(),
        ],
      }),
    answerHost:
      runtime.realm.getLocale === undefined || isHostLearned
        ? undefined
        : (key) =>
            learnedHostTexts.has(formatValue(key))
              ? undefined
              : getHostAnswer(key, runtime.realm, system),
    entryCache: missEntryCache,
  };
};
