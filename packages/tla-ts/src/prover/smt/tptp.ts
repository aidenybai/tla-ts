import { TlaUnsupportedError } from "../../errors";
import { CAST_BOOL } from "./format";

type SExpression = string | SExpression[];

type Binding =
  | { kind: "variable"; name: string }
  | { kind: "value"; expression: SExpression; scope: Scope };

type Scope = ReadonlyMap<string, Binding>;

interface Definition {
  value: string;
  axiom: string;
}

interface Translation {
  names: Map<string, string>;
  predicates: Set<string>;
  definitions: Map<string, Definition>;
  variableCount: number;
}

const CONNECTIVES = new Set(["true", "false", "not", "and", "or", "=>", "=", "distinct"]);

const readNextCommand = (
  script: string,
  startPos: number,
): { command: SExpression; nextPos: number } | undefined => {
  const len = script.length;
  let i = startPos;
  while (i < len) {
    const c = script.charCodeAt(i);
    if (c <= 32) {
      i++;
      continue;
    }
    if (c === 59) {
      const nl = script.indexOf("\n", i + 1);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    break;
  }
  if (i >= len) return undefined;
  const first = script.charCodeAt(i);
  if (first !== 40) {
    if (first === 124) {
      const close = script.indexOf("|", i + 1);
      if (close !== -1) return { command: script.slice(i, close + 1), nextPos: close + 1 };
    }
    const start = i++;
    while (i < len) {
      const ch = script.charCodeAt(i);
      if (ch <= 32 || ch === 40 || ch === 41 || ch === 124) break;
      i++;
    }
    return { command: script.slice(start, i), nextPos: i };
  }
  const top: SExpression[] = [];
  const open: SExpression[][] = [top];
  i++;
  while (i < len && open.length > 0) {
    const c = script.charCodeAt(i);
    if (c <= 32) {
      i++;
      continue;
    }
    if (c === 59) {
      const nl = script.indexOf("\n", i + 1);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (c === 40) {
      const list: SExpression[] = [];
      open[open.length - 1].push(list);
      open.push(list);
      i++;
      continue;
    }
    if (c === 41) {
      open.pop();
      i++;
      continue;
    }
    if (c === 124) {
      const close = script.indexOf("|", i + 1);
      if (close !== -1) {
        open[open.length - 1].push(script.slice(i, close + 1));
        i = close + 1;
        continue;
      }
      i++;
      continue;
    }
    const start = i++;
    while (i < len) {
      const ch = script.charCodeAt(i);
      if (ch <= 32 || ch === 40 || ch === 41 || ch === 124) break;
      i++;
    }
    open[open.length - 1].push(script.slice(start, i));
  }
  return { command: top, nextPos: i };
};

const getSymbol = (expression: SExpression) => {
  if (typeof expression === "string") return expression;
  throw new TlaUnsupportedError("an indexed SMT-LIB symbol");
};

const getItems = (expression: SExpression) => {
  if (typeof expression !== "string") return expression;
  throw new TlaUnsupportedError(`the SMT-LIB token ${expression}`);
};

const getName = (translation: Translation, symbol: string) => {
  const known = translation.names.get(symbol);
  if (known !== undefined) return known;
  const name = `f${translation.names.size}_${symbol.replace(/\W/g, "_")}`;
  translation.names.set(symbol, name);
  return name;
};

const applyName = (name: string, args: readonly string[]) =>
  args.length === 0 ? name : `${name}(${args.join(",")})`;

const joinFormulas = (formulas: readonly string[], operator: "&" | "|") =>
  formulas.length === 0
    ? operator === "&"
      ? "$true"
      : "$false"
    : formulas.length === 1
      ? formulas[0]
      : `(${formulas.join(` ${operator} `)})`;

const quantify = (variables: readonly string[], body: string, quantifier: "!" | "?" = "!") =>
  variables.length === 0 ? body : `(${quantifier} [${variables.join(",")}] : ${body})`;

const bindLet = (bindingsExpr: SExpression, scope: Scope) => {
  const inner = new Map(scope);
  const bindings = getItems(bindingsExpr);
  for (let i = 0; i < bindings.length; i++) {
    const items = getItems(bindings[i]);
    inner.set(getSymbol(items[0]), { kind: "value", expression: items[1], scope });
  }
  return inner;
};

const isFormula = (expression: SExpression, translation: Translation, scope: Scope): boolean => {
  const isAtom = typeof expression === "string";
  const head = isAtom ? expression : getSymbol(expression[0]);
  const bound = scope.get(head);
  if (bound?.kind === "value") return isFormula(bound.expression, translation, bound.scope);
  if (!isAtom) {
    if (head === "ite") return isFormula(expression[2], translation, scope);
    if (head === "let") return isFormula(expression[2], translation, bindLet(expression[1], scope));
    if (head === "!") return isFormula(expression[1], translation, scope);
  }
  return (
    CONNECTIVES.has(head) ||
    head === "forall" ||
    head === "exists" ||
    translation.predicates.has(head)
  );
};

const getFreeVariables = (text: string) => {
  const bound = new Set(
    [...text.matchAll(/[!?] \[([^\]]*)\]/g)].flatMap((binder) => binder[1].split(",")),
  );
  return [...new Set(text.match(/\bX\d+\b/g))].filter((variable) => !bound.has(variable));
};

const defineConditional = (
  translation: Translation,
  condition: string,
  consequent: string,
  alternative: string,
) => {
  const getBody = (value: string) =>
    `((${condition} => (${value} = ${consequent})) & ((~ ${condition}) => (${value} = ${alternative})))`;
  const key = getBody("");
  const known = translation.definitions.get(key);
  if (known !== undefined) return known.value;
  const variables = getFreeVariables(key);
  const value = applyName(`d${translation.definitions.size}`, variables);
  translation.definitions.set(key, { value, axiom: quantify(variables, getBody(value)) });
  return value;
};

const printTerm = (expression: SExpression, translation: Translation, scope: Scope): string => {
  if (typeof expression === "string") {
    const bound = scope.get(expression);
    if (bound !== undefined)
      return bound.kind === "variable"
        ? bound.name
        : printTerm(bound.expression, translation, bound.scope);
    return getName(translation, expression);
  }
  const head = getSymbol(expression[0]);
  const bound = scope.get(head);
  if (bound !== undefined)
    return bound.kind === "variable"
      ? bound.name
      : printTerm(bound.expression, translation, bound.scope);
  if (head === "let") return printTerm(expression[2], translation, bindLet(expression[1], scope));
  if (head === "!") return printTerm(expression[1], translation, scope);
  if (head === "ite")
    return defineConditional(
      translation,
      printFormula(expression[1], translation, scope),
      printTerm(expression[2], translation, scope),
      printTerm(expression[3], translation, scope),
    );
  if (head === CAST_BOOL) {
    const condition = printFormula(expression[1], translation, scope);
    if (condition === "$true") return "true_value";
    if (condition === "$false") return "false_value";
    return defineConditional(translation, condition, "true_value", "false_value");
  }
  const name = getName(translation, head);
  const argCount = expression.length - 1;
  if (argCount === 0) return name;
  const printedArgs: string[] = [];
  printedArgs.length = argCount;
  for (let i = 0; i < argCount; i++)
    printedArgs[i] = printTerm(expression[i + 1], translation, scope);
  return `${name}(${printedArgs.join(",")})`;
};

const EMPTY_SCOPE: Scope = new Map();

const printQuantifier = (
  quantifier: "forall" | "exists",
  bindersExpr: SExpression,
  bodyExpr: SExpression,
  translation: Translation,
  scope: Scope,
): string => {
  const variables: string[] = [];
  const binders = getItems(bindersExpr);
  let scopes = [new Map(scope)];
  for (let i = 0; i < binders.length; i++) {
    const binderItems = getItems(binders[i]);
    const name = getSymbol(binderItems[0]);
    const sort = getSymbol(binderItems[1]);
    if (sort === "Bool") {
      const nextScopes: Map<string, Binding>[] = [];
      for (let j = 0; j < scopes.length; j++) {
        const innerScope = scopes[j];
        const t = new Map(innerScope);
        t.set(name, { kind: "value", expression: "true", scope: EMPTY_SCOPE });
        const f = new Map(innerScope);
        f.set(name, { kind: "value", expression: "false", scope: EMPTY_SCOPE });
        nextScopes.push(t, f);
      }
      scopes = nextScopes;
      continue;
    }
    if (sort !== "Idv") throw new TlaUnsupportedError(`the SMT-LIB sort ${sort}`);
    const variable = `X${translation.variableCount++}`;
    variables.push(variable);
    for (let j = 0; j < scopes.length; j++) {
      scopes[j].set(name, { kind: "variable", name: variable });
    }
  }
  const isUniversal = quantifier === "forall";
  if (scopes.length === 1) {
    return quantify(
      variables,
      printFormula(bodyExpr, translation, scopes[0]),
      isUniversal ? "!" : "?",
    );
  }
  const bodies: string[] = [];
  bodies.length = scopes.length;
  for (let j = 0; j < scopes.length; j++) {
    bodies[j] = printFormula(bodyExpr, translation, scopes[j]);
  }
  return quantify(
    variables,
    joinFormulas(bodies, isUniversal ? "&" : "|"),
    isUniversal ? "!" : "?",
  );
};

const printRelation = (
  expression: readonly SExpression[],
  translation: Translation,
  scope: Scope,
) => {
  const count = expression.length - 1;
  const sides: string[] = [];
  sides.length = count;
  if (isFormula(expression[1], translation, scope)) {
    for (let i = 0; i < count; i++) sides[i] = printFormula(expression[i + 1], translation, scope);
    return { operator: "<=>", sides };
  }
  for (let i = 0; i < count; i++) sides[i] = printTerm(expression[i + 1], translation, scope);
  return { operator: "=", sides };
};

const printFormula = (expression: SExpression, translation: Translation, scope: Scope): string => {
  if (typeof expression === "string") {
    const bound = scope.get(expression);
    if (bound?.kind === "value") return printFormula(bound.expression, translation, bound.scope);
    if (expression === "true") return "$true";
    if (expression === "false") return "$false";
    if (!translation.predicates.has(expression))
      throw new TlaUnsupportedError(`the SMT-LIB formula ${expression}`);
    return getName(translation, expression);
  }
  const head = getSymbol(expression[0]);
  const bound = scope.get(head);
  if (bound?.kind === "value") return printFormula(bound.expression, translation, bound.scope);
  switch (head) {
    case "true":
    case "false":
      return `$${head}`;
    case "!":
      return printFormula(expression[1], translation, scope);
    case "let":
      return printFormula(expression[2], translation, bindLet(expression[1], scope));
    case "not":
      return `(~ ${printFormula(expression[1], translation, scope)})`;
    case "and":
    case "or": {
      const count = expression.length - 1;
      const items: string[] = [];
      items.length = count;
      for (let i = 0; i < count; i++)
        items[i] = printFormula(expression[i + 1], translation, scope);
      return joinFormulas(items, head === "and" ? "&" : "|");
    }
    case "=>": {
      const count = expression.length - 1;
      const items: string[] = [];
      items.length = count;
      for (let i = 0; i < count; i++)
        items[i] = printFormula(expression[i + 1], translation, scope);
      let acc = items[count - 1];
      for (let i = count - 2; i >= 0; i--) acc = `(${items[i]} => ${acc})`;
      return acc;
    }
    case "ite": {
      const condition = printFormula(expression[1], translation, scope);
      const consequent = printFormula(expression[2], translation, scope);
      const alternative = printFormula(expression[3], translation, scope);
      return `((${condition} => ${consequent}) & ((~ ${condition}) => ${alternative}))`;
    }
    case "=": {
      const relation = printRelation(expression, translation, scope);
      const sides = relation.sides;
      const pairs: string[] = [];
      for (let i = 1; i < sides.length; i++) {
        pairs.push(`(${sides[i - 1]} ${relation.operator} ${sides[i]})`);
      }
      return joinFormulas(pairs, "&");
    }
    case "distinct": {
      const relation = printRelation(expression, translation, scope);
      const sides = relation.sides;
      const pairs: string[] = [];
      for (let i = 0; i < sides.length; i++) {
        for (let j = i + 1; j < sides.length; j++) {
          pairs.push(`(~ (${sides[i]} ${relation.operator} ${sides[j]}))`);
        }
      }
      return joinFormulas(pairs, "&");
    }
    case "forall":
    case "exists":
      return printQuantifier(head, expression[1], expression[2], translation, scope);
    default: {
      if (!translation.predicates.has(head))
        throw new TlaUnsupportedError(`the SMT-LIB formula ${head}`);
      const name = getName(translation, head);
      const argCount = expression.length - 1;
      if (argCount === 0) return name;
      const printedArgs: string[] = [];
      printedArgs.length = argCount;
      for (let i = 0; i < argCount; i++) {
        printedArgs[i] = printTerm(expression[i + 1], translation, scope);
      }
      return `${name}(${printedArgs.join(",")})`;
    }
  }
};

export const convertToTptp = (script: string) => {
  const translation: Translation = {
    names: new Map(),
    predicates: new Set(),
    definitions: new Map(),
    variableCount: 0,
  };
  const axioms: string[] = [];
  let goal: string | undefined;
  let pos = 0;
  let next: { command: SExpression; nextPos: number } | undefined;
  while ((next = readNextCommand(script, pos)) !== undefined) {
    pos = next.nextPos;
    const command = next.command;
    const isAtom = typeof command === "string";
    const head = isAtom ? command : getSymbol(command[0]);
    if (head === "declare-fun" && !isAtom && command[3] === "Bool") {
      translation.predicates.add(getSymbol(command[1]));
    }
    if (head !== "assert" || isAtom) continue;
    const formula = command[1];
    if (Array.isArray(formula) && formula[0] === "!" && formula[3] === "|Goal|") {
      goal = printFormula(getItems(formula[1])[1], translation, EMPTY_SCOPE);
    } else {
      axioms.push(printFormula(formula, translation, EMPTY_SCOPE));
    }
  }
  const parts: string[] = [];
  let index = 0;
  for (let i = 0; i < axioms.length; i++) {
    parts.push(`fof(hypothesis_${index++}, axiom, ${axioms[i]}).\n`);
  }
  for (const definition of translation.definitions.values()) {
    parts.push(`fof(hypothesis_${index++}, axiom, ${definition.axiom}).\n`);
  }
  parts.push(`fof(goal, conjecture, ${goal ?? "$false"}).\n`);
  return parts.join("");
};
