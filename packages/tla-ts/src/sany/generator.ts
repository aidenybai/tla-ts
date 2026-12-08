import type { TlcVersion } from "../tlc/version";
import {
  type AssumeProve,
  type Definition,
  type Expression,
  type Fact,
  getChildren,
  getDefinitionExpressions,
  type Instance,
  type Module,
  type NewSymbol,
  type Proof,
  type StepBody,
} from "../ast";
import { TlaMissingModuleError, TlaSanyFatalError, TlaSyntaxError } from "../errors";
import { tokenize, type Token } from "../lexer";
import { parse } from "../parser";
import { compareLocations, isBefore } from "../resolve";
import { createBuiltins } from "./builtins";
import { getSany174LexicalError } from "./lexer";
import { getSanyParseError } from "./parse-error";
import {
  addSanyMessage,
  addToContext,
  CONSTANT_DECL_KIND,
  type Context,
  createContext,
  formatSanyLocation,
  getContextModule,
  getContextSymbol,
  type ModuleNode,
  type SanyLocation,
  type SanyMessage,
  type SymbolNode,
  VARIABLE_DECL_KIND,
} from "./nodes";
import { createSelectorResolver } from "./selectors";
import { createSourceFile, getPreComments, getTokenIndex, type SourceFile } from "./source";
import {
  createFormalParam,
  createNullNode,
  createOpAppl,
  createOpArg,
  createOpDef,
  getBuiltin,
  getModule,
  getTopContext,
  getUnitLocation,
  isSameOrigin,
  matchArguments,
  type ModuleGeneration,
  resolveModule,
  resolveSymbol,
} from "./generation";
import { resolveSynonym } from "../tlc/jar-data";
import {
  checkForUndefinedRecursiveOps,
  checkRecursiveSection,
  createDeclaration,
  createSubstIn,
  generateInstance,
  processFunction,
  processModuleDefinition,
  processOperator,
  processRecursive,
} from "./generator-definitions";
import { generateArgument, generateExpression } from "./generator-expressions";
import { generateLet } from "./generator-let";
import { generateUseOrHide, processAssumption, processTheorem } from "./generator-proofs";

export interface SanySpecification {
  root: ModuleNode;
  modules: ModuleNode[];
  messages: SanyMessage[];
}

export interface ParsedSanySource extends ParsedSource {
  dependencies: { extendees: string[]; instancees: string[] };
}

// A spec SANY parsed, whose modules generate analyzes in the order of sources.
interface ParsedSanySpecification {
  sources: ParsedSanySource[];
  generate: () => SanySpecification;
}

export interface ParsedSource {
  text: string;
  module: Module;
  tokens: Token[];
}

interface SanyGenerationOptions {
  rootFileName?: string;
  rootFilePath?: string;
  onParse?: (name: string) => void;
  onAnalyze?: (name: string) => void;
  onModule?: (module: ModuleNode, messages: SanyMessage[]) => void;
  version?: TlcVersion;
  rootExtendees?: string[];
  parsedSources?: ReadonlyMap<string, ParsedSource>;
}

interface UnresolvedName {
  name: string;
  importer: string;
  namingModule: string;
}

const getKindName = (symbol: SymbolNode) =>
  symbol.kind === "OpDef" || symbol.kind === "FormalParam" ? "definition" : "declaration";

const addInstances = (instances: Instance[], instance: Instance) => {
  instances.push(instance);
  for (const substitution of instance.substitutions)
    addLetInstances(instances, substitution.expression);
};

const addLetInstances = (instances: Instance[], expression: Expression) => {
  if (expression.kind === "Let") {
    for (const definition of [...expression.definitions, ...(expression.instances ?? [])].sort(
      (left, right) => compareLocations(left.location, right.location),
    ))
      addDefinitionInstances(instances, definition);
    return addLetInstances(instances, expression.body);
  }
  const children = getChildren(expression);
  for (let index = 0; index < children.length; index++) {
    addLetInstances(instances, children[index]);
  }
};

const addDefinitionInstances = (instances: Instance[], definition: Definition | Instance) => {
  if (definition.kind === "Instance") return addInstances(instances, definition);
  for (const expression of getDefinitionExpressions(definition))
    addLetInstances(instances, expression);
};

const addFactInstances = (instances: Instance[], use: { facts: Fact[]; defs: Fact[] }) => {
  const addFact = (fact: Fact) => {
    if (fact.kind !== "ModuleFact") addLetInstances(instances, fact);
  };
  for (const item of use.facts) addFact(item);
  for (const item of use.defs) addFact(item);
};

const addStatementInstances = (
  instances: Instance[],
  statement: Expression | AssumeProve | NewSymbol,
) => {
  if (statement.kind === "NewSymbol") {
    if (statement.set) addLetInstances(instances, statement.set);
    return;
  }
  if (statement.kind !== "AssumeProve") return addLetInstances(instances, statement);
  for (const assumption of statement.assumptions) addStatementInstances(instances, assumption);
  addStatementInstances(instances, statement.conclusion);
};

const addStepInstances = (instances: Instance[], body: StepBody) => {
  switch (body.kind) {
    case "Use":
    case "Hide":
      return addFactInstances(instances, body);
    case "Instance":
      return addInstances(instances, body);
    case "Define":
      for (const definition of body.definitions) addDefinitionInstances(instances, definition);
      return;
    case "Have":
    case "Case":
      return addLetInstances(instances, body.expression);
    case "Witness":
      for (const expression of body.expressions) addLetInstances(instances, expression);
      return;
    case "Take":
      for (const bound of body.bounds) addLetInstances(instances, bound.set);
      return;
    case "Pick":
      for (const bound of body.bounds) addLetInstances(instances, bound.set);
      return addLetInstances(instances, body.body);
    case "Assert":
      return addStatementInstances(instances, body.statement);
    case "Qed":
      return;
  }
};

const addProofInstances = (instances: Instance[], proof: Proof | undefined) => {
  if (proof?.kind === "By") return addFactInstances(instances, proof);
  if (proof?.kind !== "Steps") return;
  for (const step of proof.steps) {
    addStepInstances(instances, step.body);
    addProofInstances(instances, step.proof);
  }
};

const isInternalInstance = (module: Module, instance: Instance) => {
  const seen = new Set<string>();
  for (const unit of module.units) {
    if (unit.kind === "Module") seen.add(unit.module.name);
    if (unit.kind === "Instance" && unit.instance.module === instance.module) {
      return seen.has(instance.module);
    }
  }
  // Deviation from SANY: SpecObj#instanceResolvesToInternalModule reads only top-level INSTANCEs, so SANY loads an inner module that only a LET instantiates a second time. MonolithSpecExtractor#module copies it from the root file up to the first ==== line, so SANY rejects it as multiply defined, or fails to parse it when it has an inner module of its own.
  return module.modules.some(
    (inner) => inner.name === instance.module && isBefore(inner.location, instance.location),
  );
};

const getDependencies = (module: Module) => {
  const extendees: string[] = [];
  const instancees: string[] = [];
  const importers = new Map<string, string>();
  const visit = (current: Module, context: Map<string, Module>) => {
    const addImports = (names: string[], imports: string[]) => {
      for (const name of names) {
        imports.push(name);
        if (!importers.has(name)) importers.set(name, current.name);
      }
    };
    const isExternal = (name: string) => !context.has(name);
    addImports(current.extends.filter(isExternal), extendees);
    const instances: Instance[] = [];
    for (const unit of current.units) {
      if (unit.kind === "Instance") {
        addInstances(instances, unit.instance);
        continue;
      }
      if (unit.kind === "Definition") {
        addDefinitionInstances(instances, unit.definition);
        continue;
      }
      if (unit.kind === "Theorem") {
        addStatementInstances(instances, unit.theorem.statement);
        addProofInstances(instances, unit.theorem.proof);
        continue;
      }
      if (unit.kind === "Assumption") {
        addLetInstances(instances, unit.assumption.expression);
        continue;
      }
      if (unit.kind === "Use") addFactInstances(instances, unit.use);
    }
    addImports(
      instances
        .filter((instance) => isExternal(instance.module) && !isInternalInstance(current, instance))
        .map((instance) => instance.module),
      instancees,
    );
    const peers = new Map(context);
    for (const inner of current.modules) {
      const innerContext = new Map(peers);
      const extenders = new Set<Module>();
      const addExtendedInnerModules = (extender: Module) => {
        if (extenders.has(extender)) return;
        extenders.add(extender);
        for (const name of extender.extends) {
          const extendee = innerContext.get(name);
          if (extendee === undefined) continue;
          for (const extendeeInner of extendee.modules) {
            if (!innerContext.has(extendeeInner.name)) {
              innerContext.set(extendeeInner.name, extendeeInner);
            }
          }
          addExtendedInnerModules(extendee);
        }
      };
      addExtendedInnerModules(inner);
      visit(inner, innerContext);
      peers.set(inner.name, inner);
    }
  };
  visit(module, new Map());
  return { extendees, instancees, importers };
};

export const parseSanySpecification = (
  rootSource: string,
  loadModule: (name: string) => string | undefined,
  options: SanyGenerationOptions = {},
): ParsedSanySpecification => {
  const messages: SanyMessage[] = [];
  const addError = (location: SanyLocation | string | undefined, text: string) =>
    addSanyMessage(messages, { location, text, isWarning: false });
  const addWarning = (location: SanyLocation | undefined, text: string) =>
    addSanyMessage(messages, { location, text, isWarning: true });
  let lastId = options.version === "1.7.4" ? -1 : 0;
  const getId = () => ++lastId;
  let nullApplicationId = 0;

  // SANY creates the builtins twice, in Context's static initializer and in frontEndInitialize.
  if (options.version !== "1.7.4") createBuiltins(getId);
  const builtins = createBuiltins(getId);
  getId();
  const builtinsByName = new Map(builtins.map((builtin) => [builtin.name, builtin]));
  const externalModules = new Map<string, ModuleNode>();
  const sources = new Map<
    string,
    ParsedSource & { file: SourceFile; dependencies: ReturnType<typeof getDependencies> }
  >();

  const parseSource = (name: string, text: string) => {
    const file = (name === options.rootFileName && options.rootFilePath) || `${name}.tla`;
    const getParseFailure = (parseError: string) =>
      new TlaSanyFatalError(`Could not parse module ${name} from file ${file}`, name, parseError);
    const lexicalError = options.version === "1.7.4" ? getSany174LexicalError(text) : undefined;
    if (lexicalError !== undefined) throw getParseFailure(lexicalError);
    const parsed = options.parsedSources?.get(name);
    if (parsed?.text === text) return parsed;
    // HACK: the parser's errors are not SANY's, so a failing module gets SANY's parser's report.
    try {
      const tokens = tokenize(text);
      return { module: parse(text, "sany", tokens), tokens };
    } catch (error) {
      if (!(error instanceof TlaSyntaxError)) throw error;
      throw getParseFailure(getSanyParseError(text) ?? `***Parse Error***\n${error.message}`);
    }
  };

  const getSource = (name: string, text: string | undefined, importer?: string) => {
    const cached = sources.get(name);
    if (cached) return cached;
    if (text === undefined) {
      throw new TlaMissingModuleError(
        name,
        importer,
        options.version === "1.7.4" ? undefined : importer,
      );
    }
    options.onParse?.(name);
    const parsed = parseSource(name, text);
    const module = parsed.module;
    if (module.name !== name) {
      throw new TlaSanyFatalError(
        `File name '${name}' does not match the name '${module.name}' of the top level module it contains.`,
        undefined,
      );
    }
    const entry = {
      file: createSourceFile(module.name, text, parsed.tokens),
      text,
      tokens: parsed.tokens,
      module,
      dependencies: getModuleDependencies(name, module),
    };
    sources.set(name, entry);
    return entry;
  };

  const order: string[] = [];
  const visiting = new Set<string>();
  const path: string[] = [];
  const calculateDependencies = (name: string, text: string | undefined, importer?: string) => {
    const cycleStart = path.indexOf(name);
    if (cycleStart !== -1) {
      throw new TlaSanyFatalError(
        `Circular dependency among .tla files; dependency cycle is:\n\n  ${[...path.slice(cycleStart), name].map((file) => `${file}.tla`).join(" --> ")}`,
        undefined,
      );
    }
    if (visiting.has(name)) return;
    visiting.add(name);
    path.push(name);
    const dependencies = getSource(name, text, importer).dependencies;
    for (const dependency of [...dependencies.extendees, ...dependencies.instancees])
      calculateDependencies(dependency, loadModule(dependency), name);
    path.pop();
    order.push(name);
  };
  const resolutions = new Set<string>();
  const isResolved = (importer: string, name: string) => resolutions.has(`${importer} ${name}`);
  const findUnresolved = (
    name: string,
    kind: "extendees" | "instancees",
    visited: Set<string>,
  ): UnresolvedName | undefined => {
    const entry = sources.get(name);
    if (!entry || visited.has(name)) return undefined;
    visited.add(name);
    const dependencies = entry.dependencies;
    const unresolved = dependencies[kind].find((dependency) => !isResolved(name, dependency));
    if (unresolved !== undefined) {
      const namingModule = dependencies.importers.get(unresolved) ?? name;
      return { name: unresolved, importer: name, namingModule };
    }
    for (const dependency of [...dependencies.extendees, ...dependencies.instancees]) {
      const found = isResolved(name, dependency)
        ? findUnresolved(dependency, kind, visited)
        : undefined;
      if (found) return found;
    }
    return undefined;
  };
  const loadSpecification = (rootName: string) => {
    getSource(rootName, rootSource);
    const findNext = () =>
      findUnresolved(rootName, "extendees", new Set()) ??
      findUnresolved(rootName, "instancees", new Set());
    for (let next = findNext(); next !== undefined; next = findNext()) {
      if (!sources.has(next.name)) {
        getSource(next.name, loadModule(next.name), next.namingModule);
      }
      resolutions.add(`${next.importer} ${next.name}`);
    }
  };
  const rootName = options.rootFileName ?? parseSource("", rootSource).module.name;
  const getModuleDependencies = (name: string, module: Module) => {
    const dependencies = getDependencies(module);
    if (name !== rootName || options.rootExtendees === undefined) return dependencies;
    dependencies.extendees.splice(module.extends.length, 0, ...options.rootExtendees);
    for (const extendee of options.rootExtendees) {
      if (!dependencies.importers.has(extendee)) dependencies.importers.set(extendee, name);
    }
    return dependencies;
  };
  loadSpecification(rootName);
  calculateDependencies(rootName, rootSource);
  const assumeProveScopes: ModuleGeneration["assumeProveScopes"] = new WeakMap();
  const labelGoals: ModuleGeneration["labelGoals"] = new WeakMap();

  const generateModule = (
    ast: Module,
    file: SourceFile,
    parent: ModuleNode | undefined,
    contexts: Context[],
    recursion = { sectionCount: 0, unresolvedCount: [0], unresolvedSum: 0 },
  ): ModuleNode => {
    const currentModule: ModuleNode = {
      kind: "Module",
      id: getId(),
      name: ast.name,
      location: getUnitLocation(file, ast.location),
      extendees: [],
      context: getTopContext(contexts),
      constantDecls: undefined,
      variableDecls: undefined,
      opDefs: undefined,
      thmOrAssDefs: undefined,
      topLevel: [],
      definitions: [],
      opDefsInRecursiveSection: [],
      isLevelChecked: false,
      levelCorrect: true,
      argLevelParams: new Map(),
      levelConstraints: new Map(),
      argLevelConstraints: new Map(),
      records: [],
    };
    if (parent) parent.definitions.push(currentModule);
    const generation: ModuleGeneration = {
      version: options.version,
      addError,
      addWarning,
      getId,
      builtinsByName,
      externalModules,
      nullApplicationId,
      file,
      contexts,
      currentModule,
      curLevel: 0,
      recursion,
      functions: [],
      exceptStack: [],
      exceptSpecStack: [],
      labelScopes: [],
      assumeContexts: new WeakSet(),
      assumeProveState: {
        depth: 0,
        isDeclared: [],
        goal: undefined,
        goalClause: 0,
      },
      assumeProveScopes,
      labelGoals,
      recursiveDeclarations: [],
      generateLet: (expression) => generateLet(generation, expression),
      selectorToNode: createSelectorResolver({
        version: options.version,
        resolveSymbol: (name) => resolveSymbol(contexts, name),
        resolveSynonym,
        generateExpression: (expression) => generateExpression(generation, expression),
        generateArgument: (operator, index, argument, location) =>
          generateArgument(generation, operator, index, argument, location),
        createOpAppl: (operator, operands, location) => {
          const node = createOpAppl(generation, operator, operands, location);
          matchArguments(generation, operator, operands, location);
          return node;
        },
        createOpArg: (operator, location) => createOpArg(generation, operator, location),
        createFormalParam: (name, arity, location) =>
          createFormalParam(generation, name, arity, location, false),
        createLambda: (params, body, location) =>
          createOpDef(generation, {
            name: "LAMBDA",
            params,
            body,
            location,
            preComments: getPreComments(
              file,
              getTokenIndex(file, { line: location.beginLine, column: location.beginColumn }),
            ),
          }),
        copySubstIn: (prefix, body) =>
          createSubstIn(
            generation,
            "SubstIn",
            prefix.substs,
            body,
            prefix.instantiatedModule,
            prefix.location,
            prefix.instantiatingModule,
          ),
        getBuiltin: (name) => getBuiltin(generation, name),
        addError: (location, text) => {
          addError(location, text);
          return createNullNode(generation);
        },
        isOutOfLabelScope: (label) => {
          const goal = generation.labelGoals.get(label);
          return (
            goal !== undefined &&
            goal.scope.isDeclaredBefore[goal.clause] &&
            goal.scope.isSuffices === goal.scope.isInProof
          );
        },
        isOutOfClauseScope: (assumeProve, position) => {
          const scope = generation.assumeProveScopes.get(assumeProve);
          return (
            scope !== undefined &&
            scope.isDeclaredBefore[position - 1] &&
            (!scope.hasGoal || scope.isSuffices === scope.isInProof)
          );
        },
      }),
    };

    for (const name of ast.extends) {
      const extendee = getModule(generation, name);
      currentModule.extendees.push(extendee);
      const context = getTopContext(contexts);
      for (const symbol of extendee.context.symbols) {
        if (
          symbol.kind !== "Module" &&
          symbol.kind !== "FormalParam" &&
          symbol.kind !== "OpDecl" &&
          symbol.isLocal
        ) {
          continue;
        }
        const existing =
          symbol.kind === "Module"
            ? getContextModule(context, symbol.name)
            : getContextSymbol(context, symbol.name);
        if (existing === undefined) addToContext(context, symbol);
        else if (existing !== symbol && existing.kind !== symbol.kind) {
          addError(
            symbol.location,
            `The ${getKindName(symbol)} of '${symbol.name}' conflicts with \nits ${getKindName(existing)} at ${formatSanyLocation(existing.location)}.`,
          );
        } else if (existing !== symbol && !isSameOrigin(existing, symbol)) {
          // SANY's Context.mergeExtendContext names the kind of the existing symbol twice.
          addWarning(
            symbol.location,
            `Warning: the ${getKindName(existing)} of '${symbol.name}' conflicts with \nits ${getKindName(existing)} at ${formatSanyLocation(existing.location)}.`,
          );
        }
      }
      for (const definition of extendee.topLevel) currentModule.topLevel.push(definition);
    }

    for (const unit of ast.units) {
      switch (unit.kind) {
        case "Variables":
          checkRecursiveSection(generation, unit.location, "A VARIABLE declaration");
          for (const declaration of unit.declarations)
            createDeclaration(generation, declaration, VARIABLE_DECL_KIND);
          break;
        case "Constants":
          checkRecursiveSection(generation, unit.location, "A declaration");
          for (const declaration of unit.declarations)
            createDeclaration(generation, declaration, CONSTANT_DECL_KIND);
          break;
        case "Recursive":
          processRecursive(generation, unit.declarations);
          break;
        case "Definition":
          if (unit.definition.kind === "Function")
            processFunction(generation, unit.definition, undefined);
          else processOperator(generation, unit.definition, undefined);
          break;
        case "Instance":
          if (unit.instance.name === undefined) generateInstance(generation, unit.instance);
          else processModuleDefinition(generation, unit.instance, undefined, undefined);
          break;
        case "Assumption":
          checkRecursiveSection(generation, unit.assumption.location, "An ASSUME");
          processAssumption(generation, unit.assumption);
          break;
        case "Theorem":
          checkRecursiveSection(generation, unit.theorem.location, "A THEOREM");
          processTheorem(generation, unit.theorem);
          break;
        case "Use":
          checkRecursiveSection(generation, unit.use.location, "A USE or HIDE");
          currentModule.topLevel.push(generateUseOrHide(generation, unit.use));
          break;
        case "Module": {
          checkRecursiveSection(generation, unit.module.location, "A MODULE ");
          const inner = generateModule(
            unit.module,
            file,
            currentModule,
            [...contexts, createContext()],
            generation.recursion,
          );
          for (const definition of inner.opDefsInRecursiveSection)
            currentModule.opDefsInRecursiveSection.push(definition);
          const binding = resolveModule(generation, inner.name);
          if (binding === undefined) addToContext(getTopContext(contexts), inner);
          else if (binding !== inner) {
            addError(
              inner.location,
              `Multiply-defined module '${inner.name}': this definition or declaration conflicts \nwith the one at ${formatSanyLocation(binding.location)}.`,
            );
          }
          break;
        }
      }
    }

    checkForUndefinedRecursiveOps(generation);

    return currentModule;
  };

  const generate = () => {
    const modules = order.map((name) => {
      options.onAnalyze?.(name);
      // SANY's Generator creates nullODN, nullOAN, nullOpArg and nullLabelNode for each module.
      nullApplicationId = Array.from({ length: 4 }, getId)[1];
      const entry = getSource(name, undefined);
      const context = createContext();
      for (const builtin of builtins.toReversed()) addToContext(context, builtin);
      const module = generateModule(entry.module, entry.file, undefined, [context]);
      externalModules.set(name, module);
      options.onModule?.(module, messages);
      return module;
    });
    return { root: modules[modules.length - 1], modules, messages };
  };
  return { sources: order.map((name) => getSource(name, undefined)), generate };
};
