import { checkSequentially, type CheckResult } from "../../check";
import { parseConfig } from "../../config";
import { TlaTypeScriptError } from "../../errors";
import { parseModule } from "../../parser";
import type { GraphState, StateGraph } from "../../state-graph";
import { formatValue, type Value } from "../../values";
import { joinPath } from "../common-js";
import type { ProgramSystem } from "../system";
import type { JsTlaSpec } from "./compile";
import type { ModelRefinement } from "./frame";

export interface PreparedRefinement {
  readonly name: string;
  readonly index: number;
  readonly moduleName: string;
  readonly variables: readonly string[];
  readonly constants: readonly string[];
  readonly spec: string | undefined;
  readonly initName: string;
  readonly nextName: string;
  readonly extraConfigLines: readonly string[];
  readonly loadModule: (name: string) => string | undefined;
}

const getDirectory = (filePath: string) => {
  const slash = filePath.lastIndexOf("/");
  return slash === -1 ? "." : slash === 0 ? "/" : filePath.slice(0, slash);
};

const resolveTargetPath = (fileName: string, target: string, system: ProgramSystem): string => {
  const resolvedEntry = system.resolvePath(fileName);
  const directory = getDirectory(resolvedEntry);
  const candidate = target.startsWith("/") ? target : joinPath(directory, target);
  const resolved = system.resolvePath(candidate);
  if (system.fileExists(resolved)) return resolved;
  // Also try relative to cwd or raw target path in memory systems.
  if (system.fileExists(candidate)) return candidate;
  const fallback = system.resolvePath(target);
  if (system.fileExists(fallback)) return fallback;
  return resolved;
};

const isTlaPath = (path: string) => /\.tla$/i.test(path);

const isTypeScriptPath = (path: string) => /\.[cm]?[jt]sx?$/i.test(path);

const prepareTlaRefinement = (
  refinement: ModelRefinement,
  index: number,
  targetPath: string,
  system: ProgramSystem,
): PreparedRefinement => {
  const source = system.readFile(targetPath);
  if (source === undefined) {
    throw new TlaTypeScriptError(
      `@refines can't read ${refinement.target} (resolved to ${targetPath})`,
    );
  }
  const parsed = parseModule(source);
  const moduleName = parsed.name;
  const variables = parsed.variables.map((variable) => variable.name);
  if (variables.length === 0) {
    throw new TlaTypeScriptError(
      `@refines target ${refinement.target} declares no VARIABLES to map to`,
    );
  }
  const directory = getDirectory(targetPath);
  const cfgPath = targetPath.replace(/\.tla$/i, ".cfg");
  const cfgText = system.readFile(cfgPath);
  const parsedCfg = cfgText === undefined ? undefined : parseConfig(cfgText);
  const initName = parsedCfg?.init ?? "Init";
  const nextName = parsedCfg?.next ?? "Next";
  const spec = refinement.spec;
  const definedNames = new Set(
    parsed.definitions.flatMap((def) => (def.kind === "Operator" ? [def.name] : [])),
  );
  if (spec !== undefined) {
    if (!definedNames.has(spec)) {
      throw new TlaTypeScriptError(`@refines target ${refinement.target} doesn't define ${spec}`);
    }
  } else {
    if (!definedNames.has(initName)) {
      throw new TlaTypeScriptError(
        `@refines target ${refinement.target} doesn't define ${initName}`,
      );
    }
    if (!definedNames.has(nextName)) {
      throw new TlaTypeScriptError(
        `@refines target ${refinement.target} doesn't define ${nextName}`,
      );
    }
  }
  const extraConfigLines =
    parsedCfg === undefined ? [] : parsedCfg.rawConstants.map((line) => `CONSTANT ${line}`);
  const constants = parsed.constants
    .map((constant) => constant.name)
    .filter((name) => name !== "TsNull" && name !== "TsUndefined");
  const loadModule = (name: string): string | undefined => {
    if (name === moduleName) return source;
    const sibling = joinPath(directory, `${name}.tla`);
    return system.readFile(sibling);
  };
  return {
    name: refinement.name,
    index,
    moduleName,
    variables,
    constants,
    spec,
    initName,
    nextName,
    extraConfigLines,
    loadModule,
  };
};

const formatRecordValue = (record: Record<string, Value>, variables: readonly string[]): string => {
  const fields = variables.map((name) => `${name} |-> ${formatValue(record[name])}`);
  return `[${fields.join(", ")}]`;
};

const prepareTsRefinement = (
  refinement: ModelRefinement,
  index: number,
  targetPath: string,
  system: ProgramSystem,
  compileAbstract: (
    source: string,
    fileName: string,
    refiningStack: ReadonlySet<string>,
  ) => { spec: JsTlaSpec; variables: readonly string[] },
  refiningStack: ReadonlySet<string>,
): PreparedRefinement => {
  if (refiningStack.has(targetPath)) {
    throw new TlaTypeScriptError(`@refines forms a cycle involving ${refinement.target}`);
  }
  const source = system.readFile(targetPath);
  if (source === undefined) {
    throw new TlaTypeScriptError(
      `@refines can't read ${refinement.target} (resolved to ${targetPath})`,
    );
  }
  const nextStack = new Set(refiningStack);
  nextStack.add(targetPath);
  const compiled = compileAbstract(source, targetPath, nextStack);
  const variables = compiled.variables;
  if (variables.length === 0) {
    throw new TlaTypeScriptError(
      `@refines target ${refinement.target} has no state variables to map to`,
    );
  }

  const stateByFp = new Map<bigint, string>();
  const initialStates = new Set<string>();
  const edges = new Map<string, Set<string>>();

  const recordState = (state: GraphState): string => {
    const existing = stateByFp.get(state.fingerprint);
    if (existing !== undefined) return existing;
    const alias = state.getAlias();
    if (alias === undefined) {
      throw new TlaTypeScriptError(
        `@refines target ${refinement.target} produced a state without an alias record`,
      );
    }
    const formatted = formatRecordValue(alias, variables);
    stateByFp.set(state.fingerprint, formatted);
    return formatted;
  };

  const stateGraph: StateGraph = {
    addInitialState(state) {
      initialStates.add(recordState(state));
    },
    addStep(state, successor) {
      const from = recordState(state);
      const to = recordState(successor);
      let targets = edges.get(from);
      if (targets === undefined) {
        targets = new Set<string>();
        edges.set(from, targets);
      }
      targets.add(to);
    },
  };

  const result = checkSequentially(
    {
      ...compiled.spec,
      stateGraph,
      onPrint: () => {},
      onProgress: () => {},
    },
    Date.now(),
    Date,
    { isTypedTierSkipped: true },
  ) as CheckResult;

  if (result.status !== "success") {
    throw new TlaTypeScriptError(
      `@refines target ${refinement.target} failed model checking: ${result.failure?.message ?? result.status}`,
    );
  }

  const moduleName = `RefinementAbstract${index + 1}`;
  const stateTuple = `[${variables.map((v) => `${v} |-> ${v}`).join(", ")}]`;
  const nextTuple = `[${variables.map((v) => `${v} |-> ${v}'`).join(", ")}]`;
  const initBody =
    initialStates.size === 0 ? "FALSE" : `${stateTuple} \\in {${[...initialStates].join(", ")}}`;
  const edgeEntries = [...edges].map(
    ([from, targets]) => `(${from} :> {${[...targets].join(", ")}})`,
  );
  const edgesDef =
    edgeEntries.length === 0
      ? "AbstractEdges == <<>>"
      : `AbstractEdges ==\n  ${edgeEntries.join("\n  @@ ")}`;
  const nextBody =
    edgeEntries.length === 0
      ? "FALSE"
      : `LET cur == ${stateTuple}\n      nxt == ${nextTuple}\n  IN cur \\in DOMAIN AbstractEdges /\\ nxt \\in AbstractEdges[cur]`;

  const abstractModuleSource = [
    `---- MODULE ${moduleName} ----`,
    "EXTENDS TLC",
    "CONSTANTS TsNull, TsUndefined",
    `VARIABLES ${variables.join(", ")}`,
    edgesDef,
    `Init == ${initBody}`,
    `Next == ${nextBody}`,
    "====",
  ].join("\n");

  return {
    name: refinement.name,
    index,
    moduleName,
    variables,
    constants: [],
    spec: refinement.spec,
    initName: "Init",
    nextName: "Next",
    extraConfigLines: [],
    loadModule: (name) => (name === moduleName ? abstractModuleSource : undefined),
  };
};

export const prepareRefinements = (
  refinements: readonly ModelRefinement[],
  fileName: string,
  system: ProgramSystem,
  compileAbstract: (
    source: string,
    fileName: string,
    refiningStack: ReadonlySet<string>,
  ) => { spec: JsTlaSpec; variables: readonly string[] },
  refiningStack: ReadonlySet<string>,
): PreparedRefinement[] =>
  refinements.map((refinement, index) => {
    const targetPath = resolveTargetPath(fileName, refinement.target, system);
    if (isTlaPath(targetPath)) {
      return prepareTlaRefinement(refinement, index, targetPath, system);
    }
    if (isTypeScriptPath(targetPath)) {
      return prepareTsRefinement(
        refinement,
        index,
        targetPath,
        system,
        compileAbstract,
        refiningStack,
      );
    }
    throw new TlaTypeScriptError(
      `@refines target ${refinement.target} must be a .tla or TypeScript/JavaScript file`,
    );
  });
