import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import { createNames, isDefinitionName } from "../typescript/names";
import { getTuple, simple } from "../typescript/proof-values";
import {
  createLowering,
  getState,
  type Instance,
  type Scope,
  type Term,
  type Writer,
} from "./lower";
import type { Definition, OperatorDefinition, SpecFile, SpecProgram } from "./program";

export interface ModuleVariable {
  field: string;
  name: string;
}

interface WriterOptions {
  program: SpecProgram;
  specFile: SpecFile;
  variables: readonly ModuleVariable[];
  erasedGhosts?: ReadonlySet<string>;
  isComparingKinds?: boolean;
  getStepName: (definition: Definition) => string;
}

export const createWriter = (options: WriterOptions) => {
  const program = options.program;
  const checker = program.checker;
  const specFile = options.specFile;
  const lowering = createLowering(program);
  const sections: string[] = [];
  const constants = new Map<string, ts.Symbol>();
  const instances = new Map<string, string>();
  const instancedFiles = new Set<SpecFile>();
  const started = new Set<Definition>();
  const finished = new Set<Definition>();
  const recursive = new Set<Definition>();
  let isUsingReals = false;
  let isUsingFingerprints = false;
  const importedNames = specFile.file.statements.flatMap((statement) => {
    const bindings = ts.isImportDeclaration(statement)
      ? statement.importClause?.namedBindings
      : undefined;
    if (bindings === undefined) return [];
    return ts.isNamespaceImport(bindings)
      ? [bindings.name.text]
      : bindings.elements.map((element) => element.name.text);
  });
  const takenNames = new Set([
    ...importedNames,
    ...Array.from(specFile.definitions.values(), (definition) => definition.name),
    ...options.variables.map((variable) => variable.name),
  ]);

  const createState = (prime: string, moment: "current" | "next") =>
    getState(
      new Map(
        options.variables.map((variable) => [variable.field, simple(`${variable.name}${prime}`)]),
      ),
      moment,
    );

  const countParameters = (type: ts.Type) =>
    type.getCallSignatures().at(0)?.getParameters().length ?? 0;

  const formatOperator = (name: string, type: ts.Type) => {
    const count = countParameters(type);
    return count === 0 ? name : `${name}(${Array.from({ length: count }, () => "_").join(", ")})`;
  };

  const defineConstant = (definition: Definition) => {
    const known = constants.get(definition.name);
    if (known === undefined) {
      constants.set(definition.name, definition.symbol);
      return;
    }
    if (known !== definition.symbol) {
      throw new TlaTypeScriptError(
        `Two modules declare the constant ${definition.name}: import one of them, or give it a value with TLA.INSTANCE`,
        definition.node,
      );
    }
  };

  const writer: Writer = {
    specFile,
    current: createState("", "current"),
    next: createState("'", "next"),
    subscript:
      options.variables.length === 1
        ? options.variables[0].name
        : getTuple(options.variables.map((variable) => simple(variable.name))).text,
    define: (definition) => {
      if (definition.kind === "contract") return options.getStepName(definition);
      if (definition.kind === "constant") {
        defineConstant(definition);
        return definition.name;
      }
      if (started.has(definition) && !finished.has(definition)) recursive.add(definition);
      if (!started.has(definition)) defineOnce(definition);
      return definition.name;
    },
    defineInstance: (instance) => defineInstance(instance),
    useReals: () => {
      isUsingReals = true;
    },
    useFingerprints: () => {
      isUsingFingerprints = true;
    },
  };

  const createScope = (): Scope => ({
    kind: "formula",
    locals: new Map(),
    names: createNames(takenNames),
    moduleState: writer.current,
    writer,
    erasedGhosts: options.erasedGhosts,
    isComparingKinds: options.isComparingKinds,
  });

  const lowerOperator = (definition: OperatorDefinition, scope: Scope) => {
    let stateCount = 0;
    const names: string[] = [];
    const args = definition.lambda.parameters.map((parameter): Term => {
      if (lowering.isStateParameter(parameter, specFile)) {
        stateCount += 1;
        if (stateCount > 2) {
          throw new TlaTypeScriptError("A formula relates two states at most", parameter);
        }
        return stateCount === 1 ? writer.current : writer.next;
      }
      const name = scope.names.getFresh(
        ts.isIdentifier(parameter.name) ? parameter.name.text : "value",
      );
      const type = checker.getTypeAtLocation(parameter);
      names.push(formatOperator(name, type));
      return countParameters(type) === 0
        ? simple(name)
        : {
            ...simple(name),
            apply: (values) => ({
              text: `${name}(${values.map((value) => value.text).join(", ")})`,
              precedence: 100,
            }),
          };
    });
    const body = lowering.lowerBody(definition.lambda.body, {
      ...lowering.bind(scope, lowering.bindParameters(definition.lambda.parameters, args)),
      moduleState:
        stateCount === 0 ? scope.moduleState : stateCount === 1 ? writer.current : undefined,
    });
    return { names, body };
  };

  const lowerStatement = (node: ts.Expression) => {
    const formula = ts.isArrowFunction(node) ? node : undefined;
    const scope = createScope();
    return formula === undefined
      ? lowering.lower(node, scope)
      : lowering.lowerBody(
          formula.body,
          lowering.bind(scope, lowering.bindParameters(formula.parameters, [writer.current])),
        );
  };

  const defineOnce = (definition: Exclude<Definition, { kind: "contract" }>) => {
    started.add(definition);
    const start = sections.length;
    const name = definition.name;
    if (definition.kind === "assume" || definition.kind === "theorem") {
      const call = getPresent(definition.node.initializer);
      const formula = ts.isCallExpression(call) ? call.arguments[0] : call;
      sections.push(
        `${definition.kind === "assume" ? "ASSUME" : "THEOREM"} ${name} == ${lowerStatement(formula).text}`,
      );
    } else if (definition.kind === "operator") {
      const operator = lowerOperator(definition, createScope());
      const names = operator.names;
      const head = names.length === 0 ? name : `${name}(${names.join(", ")})`;
      sections.push(`${head} ==\n  ${operator.body.text}`);
      if (recursive.has(definition)) {
        sections.splice(
          start,
          0,
          `RECURSIVE ${names.length === 0 ? name : `${name}(${names.map(() => "_").join(", ")})`}`,
        );
      }
    } else if (definition.kind !== "instance") {
      const value = lowering.lower(getPresent(definition.node.initializer), createScope());
      const mapping = value.mapping;
      sections.push(
        recursive.has(definition) && mapping !== undefined
          ? `${name}[${mapping.variable} \\in ${mapping.domain}] ==\n  ${mapping.body}`
          : `${name} ==\n  ${value.text}`,
      );
      if (recursive.has(definition) && mapping === undefined) {
        sections.splice(start, 0, `RECURSIVE ${name}`);
      }
    }
    finished.add(definition);
  };

  const defineInstance = (instance: Instance) => {
    const target = instance.specFile;
    instancedFiles.add(target);
    for (const definition of target.definitions.values()) {
      if (definition.kind === "constant" && !instance.constants.has(definition.name)) {
        const local = [...specFile.definitions.values()].find(
          (other) => other.name === definition.name,
        );
        if (local !== undefined) {
          throw new TlaTypeScriptError(
            `${definition.name} is also a constant of ${target.moduleName}: import it from there, or give it a value with TLA.INSTANCE`,
            local.node,
          );
        }
        defineConstant(definition);
      }
    }
    const isTopLevel = (name: string) =>
      constants.has(name) ||
      options.variables.some((variable) => variable.name === name) ||
      [...specFile.definitions.values()].some((definition) => definition.name === name);
    const bound = [...new Set(instance.bound)].filter((name) => !isTopLevel(name));
    const substitutions = [...instance.constants, ...instance.variables]
      .filter((entry) => entry[0] !== entry[1].text)
      .map((entry) => `${entry[0]} <- ${entry[1].text}`);
    const args = bound.length === 0 ? "" : `(${bound.join(", ")})`;
    const body = `INSTANCE ${target.moduleName}${substitutions.length === 0 ? "" : ` WITH ${substitutions.join(", ")}`}`;
    const key = `${instance.name}${args} == ${body}`;
    const known = instances.get(key);
    if (known !== undefined) return known;
    let name = instance.name;
    for (let index = 1; [...instances.values()].includes(`${name}${args}`); index += 1) {
      name = `${instance.name}_${index}`;
    }
    sections.push(`${name}${args} == ${body}`);
    instances.set(key, `${name}${args}`);
    return `${name}${args}`;
  };

  return {
    writer,
    createScope,
    lowerStatement,
    addSection: (text: string) => sections.push(text),
    getDefinedNames: () =>
      Array.from(finished).flatMap((definition) =>
        definition.kind === "operator" || definition.kind === "value" ? [definition.name] : [],
      ),
    getSections: (): readonly string[] => sections,
    getConstants: () =>
      Array.from(constants, (constant) =>
        formatOperator(constant[0], checker.getTypeOfSymbol(constant[1])),
      ),
    getInstancedFiles: (): ReadonlySet<SpecFile> => instancedFiles,
    isUsingReals: () => isUsingReals,
    isUsingFingerprints: () => isUsingFingerprints,
  };
};

const requireDefinitionName = (name: string, node: ts.Node) => {
  if (isDefinitionName(name)) return;
  throw new TlaTypeScriptError(`TLA+ can't define the name ${name}: rename it`, node);
};

const writeSpecFile = (program: SpecProgram, specFile: SpecFile) => {
  const definitions = new Map(
    Array.from(specFile.definitions.values(), (definition) => [definition.name, definition.node]),
  );
  for (const [name, node] of definitions) requireDefinitionName(name, node);
  for (const property of specFile.stateType?.getProperties() ?? []) {
    const node = property.valueDeclaration ?? specFile.file;
    requireDefinitionName(property.name, node);
    if (definitions.has(property.name)) {
      throw new TlaTypeScriptError(
        `${property.name} is both a definition and a field of State: rename one of them`,
        node,
      );
    }
  }
  const variables = (specFile.stateType?.getProperties() ?? []).map((property) => ({
    field: property.name,
    name: property.name,
  }));
  const moduleWriter = createWriter({
    program,
    specFile,
    variables,
    getStepName: (definition) => {
      throw new TlaTypeScriptError(
        "A specification of its own can't use TLA.contract: write the step as (pre, post) => formula",
        definition.node,
      );
    },
  });
  for (const definition of specFile.definitions.values()) moduleWriter.writer.define(definition);
  for (const call of specFile.calls) {
    const keyword = call.expression.getText().endsWith("assume") ? "ASSUME" : "THEOREM";
    moduleWriter.addSection(`${keyword} ${moduleWriter.lowerStatement(call.arguments[0]).text}`);
  }
  const constants = moduleWriter.getConstants();
  return {
    instancedFiles: moduleWriter.getInstancedFiles(),
    text: `${[
      `---- MODULE ${specFile.moduleName} ----\nEXTENDS Integers, Sequences, FiniteSets${moduleWriter.isUsingReals() ? ", Reals" : ""}`,
      ...(constants.length === 0 ? [] : [`CONSTANTS ${constants.join(", ")}`]),
      ...(variables.length === 0
        ? []
        : [`VARIABLES ${variables.map((variable) => variable.name).join(", ")}`]),
      ...moduleWriter.getSections(),
      "====",
    ].join("\n\n")}\n`,
  };
};

export const writeSpecModules = (program: SpecProgram): ReadonlyMap<string, string> => {
  const modules = new Map<string, string>();
  const files = new Map<string, SpecFile>();
  const pending = [program.main];
  for (let specFile = pending.pop(); specFile !== undefined; specFile = pending.pop()) {
    const known = files.get(specFile.moduleName);
    if (known === specFile) continue;
    if (known !== undefined) {
      throw new TlaTypeScriptError(
        `${known.file.fileName} and ${specFile.file.fileName} both write the module ${specFile.moduleName}: rename one of them`,
        specFile.file,
      );
    }
    files.set(specFile.moduleName, specFile);
    const written = writeSpecFile(program, specFile);
    modules.set(specFile.moduleName, written.text);
    pending.push(...written.instancedFiles);
  }
  return modules;
};
