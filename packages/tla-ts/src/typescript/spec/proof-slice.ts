import type { Definition, Expression, Module, OperatorDefinition, OperatorParam } from "../../ast";
import { TlaTypeScriptError } from "../../errors";
import { parse } from "../../parser";
import { printDefinition } from "../../printer";
import {
  collectDefinitionReferences,
  getBoundNames,
  getPatternNames,
  mapBounds,
  mapChildren,
  mapExpression,
} from "./proof-expressions";
import { getRecursionAxioms } from "./proof-recursion";
import { HOOKS } from "./library";

export interface SliceModule {
  name: string;
  text: string;
}

export interface SliceOptions {
  roots: readonly string[];
  /** Whether a definition stays opaque, declared with its arity and never expanded. */
  isCut: (name: string) => boolean;
  /** Whether a definition's LET definitions become top-level operators. */
  isLifted: (name: string) => boolean;
  /** The definition of a constant that the config replaces, as `CONSTANT Slots <- StubSlots` does. */
  replaced: ReadonlyMap<string, string>;
}

export interface Slice {
  constants: string[];
  variables: string[];
  cut: OperatorParam[];
  /** The definitions in the order TLA+ needs them, each a unit of text. */
  units: string[];
  /** The operators that the slice defines by LET lifting, each with its defining equation. */
  lifted: OperatorDefinition[];
  /** The definitions that isLifted picks, as the slice defines them after lifting. */
  programs: ReadonlyMap<string, OperatorDefinition>;
  defined: ReadonlySet<string>;
  recursive: ReadonlySet<string>;
  /** The axioms that unfold each recursive operator where its recursion finishes. */
  unfoldings: ReadonlyMap<string, Unfolding>;
  /** Each definition that the roots reach, as the slice renders it. */
  definitions: ReadonlyMap<string, Definition>;
}

export interface Unfolding {
  domain: string;
  /** The operator that the recursive operator equals where its recursion finishes. */
  body: string;
  unfold: string;
  /** The operator whose truth shows that the recursion finishes, with the axiom that says so. */
  premise: string | undefined;
  enter: string | undefined;
}

interface Pooled {
  definition: Definition;
  text: string;
  references: string[];
}

const getUnitTexts = (text: string, module: Module) => {
  const lines = text.split("\n");
  const starts = module.units
    .map((unit) => (unit.kind === "Definition" ? unit.definition.location.line : 0))
    .filter((line) => line > 0);
  const ends = [
    ...module.units.map((unit) =>
      unit.kind === "Definition"
        ? unit.definition.location.line
        : unit.kind === "Module"
          ? unit.module.location.line
          : "location" in unit
            ? unit.location.line
            : 0,
    ),
    lines.findLastIndex((line) => /^={4,}/.test(line)) + 1,
  ]
    .filter((line) => line > 0)
    .toSorted((left, right) => left - right);
  return new Map(
    starts.map((start) => {
      const end = ends.find((line) => line > start) ?? lines.length + 1;
      return [
        start,
        lines
          .slice(start - 1, end - 1)
          .join("\n")
          .trimEnd(),
      ];
    }),
  );
};

const HOOK_NAMES = new RegExp(`(?<![A-Za-z0-9_])(${[...HOOKS.keys()].join("|")})(?=\\()`, "g");

const renameHooks = (expression: Expression): Expression => {
  const rename = (name: string) => (HOOKS.has(name) ? `Program${name}` : name);
  return mapExpression(expression, (inner) =>
    inner.kind === "Apply" && HOOKS.has(inner.operator)
      ? { ...inner, operator: rename(inner.operator) }
      : inner,
  );
};

interface LetTarget {
  name: string;
  args: Expression[];
}

const liftDefinition = (
  definition: OperatorDefinition,
  getName: (base: string) => string,
): OperatorDefinition[] | undefined => {
  const lifted: OperatorDefinition[] = [];
  let isLiftable = true;
  const location = definition.location;
  const toArgument = (param: OperatorParam): Expression => ({
    kind: "Identifier",
    name: param.name,
    location,
  });
  const lift = (
    expression: Expression,
    scope: readonly OperatorParam[],
    targets: ReadonlyMap<string, LetTarget>,
  ): Expression => {
    const recurse = (inner: Expression, names: readonly string[] = []) => {
      const shadowed = names.filter((name) => targets.has(name));
      const narrowed =
        shadowed.length === 0
          ? targets
          : new Map([...targets].filter((entry) => !shadowed.includes(entry[0])));
      return lift(
        inner,
        names.length === 0 ? scope : [...scope, ...names.map((name) => ({ name, arity: 0 }))],
        narrowed,
      );
    };
    switch (expression.kind) {
      case "Identifier": {
        const target = targets.get(expression.name);
        if (target === undefined) return expression;
        return target.args.length === 0
          ? { ...expression, name: target.name }
          : {
              kind: "Apply",
              operator: target.name,
              args: target.args,
              location: expression.location,
            };
      }
      case "Apply": {
        const args = expression.args.map((argument) => recurse(argument));
        const target = targets.get(expression.operator);
        return target === undefined
          ? { ...expression, args }
          : { ...expression, operator: target.name, args: [...target.args, ...args] };
      }
      case "OperatorReference":
        if (targets.has(expression.operator)) isLiftable = false;
        return expression;
      case "Let": {
        if (expression.recursive !== undefined && expression.recursive.length > 0) {
          isLiftable = false;
          return expression;
        }
        let inner = targets;
        for (const letDefinition of expression.definitions) {
          if (letDefinition.kind !== "Operator") {
            isLiftable = false;
            return expression;
          }
          const name = getName(`${definition.name}_${letDefinition.name}`);
          const own = letDefinition.params;
          const body = lift(letDefinition.body, [...scope, ...own], inner);
          lifted.push({
            kind: "Operator",
            name,
            params: [...scope, ...own],
            body,
            isLocal: false,
            isRecursive: false,
            location: letDefinition.location,
          });
          inner = new Map([...inner, [letDefinition.name, { name, args: scope.map(toArgument) }]]);
        }
        return lift(expression.body, scope, inner);
      }
      case "Lambda":
        return { ...expression, body: recurse(expression.body, expression.params) };
      case "Forall":
      case "Exists":
        return {
          ...expression,
          bounds: mapBounds(expression.bounds, (inner) => recurse(inner)),
          body: recurse(expression.body, getBoundNames(expression.bounds)),
        };
      case "UnboundedQuantifier":
        return { ...expression, body: recurse(expression.body, expression.names) };
      case "Choose":
        return {
          ...expression,
          set: expression.set === undefined ? undefined : recurse(expression.set),
          body: recurse(expression.body, getPatternNames(expression.pattern)),
        };
      case "SetFilter":
        return {
          ...expression,
          bound: { ...expression.bound, set: recurse(expression.bound.set) },
          predicate: recurse(expression.predicate, getPatternNames(expression.bound.pattern)),
        };
      case "SetMap":
        return {
          ...expression,
          bounds: mapBounds(expression.bounds, (inner) => recurse(inner)),
          expression: recurse(expression.expression, getBoundNames(expression.bounds)),
        };
      case "FunctionConstruction":
        return {
          ...expression,
          bounds: mapBounds(expression.bounds, (inner) => recurse(inner)),
          body: recurse(expression.body, getBoundNames(expression.bounds)),
        };
      case "Label":
        return { ...expression, body: recurse(expression.body, expression.params) };
      default:
        return mapChildren(expression, (inner) => recurse(inner));
    }
  };
  const body = lift(definition.body, definition.params, new Map());
  return isLiftable ? [...lifted, { ...definition, body }] : undefined;
};

const getShape = (name: string, arity: number) =>
  arity === 0 ? name : `${name}(${Array.from({ length: arity }, () => "_").join(", ")})`;

const printRoundTrip = (definition: OperatorDefinition) => {
  const printed = printDefinition(definition);
  const reparsed = parse(`---- MODULE Lifted ----\n${printed}\n====\n`, "tlc").definitions[0];
  return reparsed !== undefined && printDefinition(reparsed) === printed ? printed : undefined;
};

const getComponents = (graph: ReadonlyMap<string, readonly string[]>, roots: readonly string[]) => {
  const indices = new Map<string, number>();
  const lows = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;
  for (const root of roots) {
    if (!graph.has(root) || indices.has(root)) continue;
    const frames: { name: string; next: number }[] = [{ name: root, next: 0 }];
    indices.set(root, counter);
    lows.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      const edges = graph.get(frame.name) ?? [];
      if (frame.next < edges.length) {
        const target = edges[frame.next++];
        if (!indices.has(target)) {
          indices.set(target, counter);
          lows.set(target, counter++);
          stack.push(target);
          onStack.add(target);
          frames.push({ name: target, next: 0 });
        } else if (onStack.has(target)) {
          lows.set(frame.name, Math.min(lows.get(frame.name) ?? 0, indices.get(target) ?? 0));
        }
        continue;
      }
      frames.pop();
      if (frames.length > 0) {
        const parent = frames[frames.length - 1].name;
        lows.set(parent, Math.min(lows.get(parent) ?? 0, lows.get(frame.name) ?? 0));
      }
      if (lows.get(frame.name) !== indices.get(frame.name)) continue;
      const component: string[] = [];
      let member: string | undefined;
      do {
        member = stack.pop();
        if (member === undefined) break;
        onStack.delete(member);
        component.push(member);
      } while (member !== frame.name);
      components.push(component.toReversed());
    }
  }
  return components;
};

const isStateful = (
  name: string,
  pool: ReadonlyMap<string, Pooled>,
  variables: ReadonlySet<string>,
) => {
  const seen = new Set<string>();
  const pending = [name];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);
    for (const reference of pool.get(current)?.references ?? []) {
      if (variables.has(reference)) return true;
      pending.push(reference);
    }
  }
  return false;
};

/** Renders the definitions that a compiled spec's roots reach as one module body that TLAPS reads. */
export const getSlice = (modules: readonly SliceModule[], options: SliceOptions): Slice => {
  const pool = new Map<string, Pooled>();
  const constants = new Map<string, number>();
  const replacedArities = new Map<string, number>();
  const variables: string[] = [];
  for (const source of modules) {
    const module = parse(source.text, "tlc");
    const texts = getUnitTexts(source.text, module);
    const isProgram = source.name === "ProgramCode";
    for (const declaration of module.constants) {
      if (options.replaced.has(declaration.name))
        replacedArities.set(declaration.name, declaration.arity);
      else constants.set(declaration.name, declaration.arity);
    }
    for (const declaration of module.variables) variables.push(declaration.name);
    for (const definition of module.definitions) {
      if (!isProgram && HOOKS.has(definition.name)) continue;
      const text = texts.get(definition.location.line);
      if (text === undefined) {
        throw new TlaTypeScriptError(
          `tla-ts can't find the text of ${definition.name} in ${source.name}`,
        );
      }
      const found = new Set<string>();
      const rendered =
        isProgram || definition.kind !== "Operator"
          ? definition
          : { ...definition, body: renameHooks(definition.body) };
      collectDefinitionReferences(rendered, new Set(), found);
      pool.set(definition.name, {
        definition: rendered,
        text: isProgram ? text : text.replace(HOOK_NAMES, "Program$1"),
        references: [...found],
      });
    }
  }
  for (const [name, replacement] of options.replaced) {
    const target = pool.get(replacement)?.definition;
    const arity = target?.kind === "Operator" ? target.params.length : replacedArities.get(name);
    const params = Array.from({ length: arity ?? 0 }, (_value, index) => ({
      name: `p${index + 1}`,
      arity: 0,
    }));
    const location = { line: 0, column: 0 };
    const head = params.length === 0 ? "" : `(${params.map((param) => param.name).join(", ")})`;
    pool.set(name, {
      definition: {
        kind: "Operator",
        name,
        params,
        body:
          params.length === 0
            ? { kind: "Identifier", name: replacement, location }
            : {
                kind: "Apply",
                operator: replacement,
                args: params.map((param) => ({ kind: "Identifier", name: param.name, location })),
                location,
              },
        isLocal: false,
        isRecursive: false,
        location,
      },
      text: `${name}${head} == ${replacement}${head}`,
      references: [replacement],
    });
  }
  const graph = new Map<string, string[]>();
  const cut: OperatorParam[] = [];
  const pending = [...options.roots];
  while (pending.length > 0) {
    const name = pending.pop();
    if (name === undefined || graph.has(name) || !pool.has(name)) continue;
    const pooled = pool.get(name);
    if (pooled === undefined) continue;
    if (options.isCut(name)) {
      graph.set(name, []);
      const definition = pooled.definition;
      cut.push({ name, arity: definition.kind === "Function" ? 0 : definition.params.length });
      continue;
    }
    const edges = pooled.references.filter((reference) => pool.has(reference));
    graph.set(name, edges);
    pending.push(...edges);
  }
  const taken = new Set(pool.keys());
  const getName = (base: string) => {
    let name = base;
    for (let suffix = 1; taken.has(name); suffix++) name = `${base}${suffix}`;
    taken.add(name);
    return name;
  };
  const isCutName = new Set(cut.map((param) => param.name));
  const units: string[] = [];
  const lifted: OperatorDefinition[] = [];
  const programs = new Map<string, OperatorDefinition>();
  const defined = new Set<string>();
  const recursive = new Set<string>();
  const unfoldings = new Map<string, Unfolding>();
  for (const component of getComponents(graph, options.roots)) {
    const members = component.filter((name) => !isCutName.has(name));
    if (members.length === 0) continue;
    const head = members[0];
    const isCyclic = members.length > 1 || (graph.get(head) ?? []).includes(head);
    if (isCyclic) {
      const stateful = members.find((name) => isStateful(name, pool, new Set(variables)));
      if (stateful !== undefined) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a spec whose recursive ${stateful} reads its state`,
        );
      }
      const shapes = members.map((name) => {
        const definition = pool.get(name)?.definition;
        return getShape(name, definition?.kind === "Operator" ? definition.params.length : 0);
      });
      units.push(`RECURSIVE ${shapes.join(", ")}`);
      for (const name of members) recursive.add(name);
    }
    for (const name of members) {
      const pooled = pool.get(name);
      if (pooled === undefined) continue;
      defined.add(name);
      const definition = pooled.definition;
      const parts =
        !isCyclic && definition.kind === "Operator" && options.isLifted(name)
          ? liftDefinition(definition, getName)
          : undefined;
      const printed = parts?.map(printRoundTrip);
      if (
        parts === undefined ||
        printed === undefined ||
        printed.some((text) => text === undefined)
      ) {
        units.push(pooled.text);
        if (definition.kind === "Operator" && options.isLifted(name))
          programs.set(name, definition);
        continue;
      }
      for (const text of printed) if (text !== undefined) units.push(text);
      lifted.push(...parts.slice(0, -1));
      for (const part of parts) {
        programs.set(part.name, part);
        defined.add(part.name);
      }
    }
    if (!isCyclic) continue;
    const cycle = new Map(
      members.flatMap((name) => {
        const definition = pool.get(name)?.definition;
        if (definition?.kind !== "Operator") return [];
        const isPlain = /^\w+$/.test(name) && definition.params.every((param) => param.arity === 0);
        const domain = isPlain ? getName(`JsDomain_${name}`) : undefined;
        return [[name, { definition, domain }] as const];
      }),
    );
    const domains = [...cycle.values()].flatMap((member) =>
      member.domain === undefined ? [] : [getShape(member.domain, member.definition.params.length)],
    );
    if (domains.length > 0) units.push(`CONSTANTS ${domains.join(", ")}`);
    for (const [name, member] of cycle) {
      const axioms = getRecursionAxioms(name, cycle, getName);
      if (axioms === undefined || member.domain === undefined) continue;
      units.push(...axioms.units);
      unfoldings.set(name, {
        domain: member.domain,
        body: axioms.body,
        unfold: axioms.unfold,
        premise: axioms.premise,
        enter: axioms.enter,
      });
    }
  }
  return {
    constants: [...constants].map((entry) => getShape(entry[0], entry[1])),
    variables: [...new Set(variables)],
    cut,
    units,
    lifted,
    programs,
    defined,
    recursive,
    unfoldings,
    definitions: new Map(
      [...graph.keys()].flatMap((name) => {
        const definition = pool.get(name)?.definition;
        return definition === undefined ? [] : [[name, definition] as const];
      }),
    ),
  };
};

export const printExpression = (expression: Expression) =>
  printDefinition({
    kind: "Operator",
    name: "Printed",
    params: [],
    body: expression,
    isLocal: false,
    isRecursive: false,
    location: expression.location,
  }).replace(/^Printed ==\s*/, "");
