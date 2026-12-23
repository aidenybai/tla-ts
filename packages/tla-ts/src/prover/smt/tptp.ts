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

const readExpressions = (script: string) => {
  const root: SExpression[] = [];
  const open: SExpression[][] = [root];
  for (const [token] of script.matchAll(/;.*|\(|\)|\|[^|]*\||[^\s()|]+/g)) {
    if (token.startsWith(";")) continue;
    const current = open[open.length - 1];
    if (token === ")") {
      open.pop();
      continue;
    }
    if (token !== "(") {
      current.push(token);
      continue;
    }
    const list: SExpression[] = [];
    current.push(list);
    open.push(list);
  }
  return root;
};

const getSymbol = (expression: SExpression) => {
  if (typeof expression === "string") return expression;
  throw new TlaUnsupportedError("an indexed SMT-LIB symbol");
};

const getItems = (expression: SExpression) => {
  if (typeof expression !== "string") return expression;
  throw new TlaUnsupportedError(`the SMT-LIB token ${expression}`);
};

const splitCall = (expression: SExpression): [string, SExpression[]] =>
  typeof expression === "string"
    ? [expression, []]
    : [getSymbol(expression[0]), expression.slice(1)];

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

const bindLet = (args: readonly SExpression[], scope: Scope) => {
  const inner = new Map(scope);
  for (const binding of getItems(args[0])) {
    const [name, expression] = getItems(binding);
    inner.set(getSymbol(name), { kind: "value", expression, scope });
  }
  return inner;
};

const isFormula = (expression: SExpression, translation: Translation, scope: Scope): boolean => {
  const [head, args] = splitCall(expression);
  const bound = scope.get(head);
  if (bound?.kind === "value") return isFormula(bound.expression, translation, bound.scope);
  if (head === "ite") return isFormula(args[1], translation, scope);
  if (head === "let") return isFormula(args[1], translation, bindLet(args, scope));
  if (head === "!") return isFormula(args[0], translation, scope);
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
  const [head, args] = splitCall(expression);
  const bound = scope.get(head);
  if (bound !== undefined)
    return bound.kind === "variable"
      ? bound.name
      : printTerm(bound.expression, translation, bound.scope);
  if (head === "let") return printTerm(args[1], translation, bindLet(args, scope));
  if (head === "!") return printTerm(args[0], translation, scope);
  if (head === "ite")
    return defineConditional(
      translation,
      printFormula(args[0], translation, scope),
      printTerm(args[1], translation, scope),
      printTerm(args[2], translation, scope),
    );
  if (head === CAST_BOOL) {
    const condition = printFormula(args[0], translation, scope);
    if (condition === "$true") return "true_value";
    if (condition === "$false") return "false_value";
    return defineConditional(translation, condition, "true_value", "false_value");
  }
  return applyName(
    getName(translation, head),
    args.map((argument) => printTerm(argument, translation, scope)),
  );
};

const printQuantifier = (
  quantifier: "forall" | "exists",
  args: readonly SExpression[],
  translation: Translation,
  scope: Scope,
): string => {
  const variables: string[] = [];
  let scopes = [new Map(scope)];
  for (const binder of getItems(args[0])) {
    const [name, sort] = getItems(binder).map(getSymbol);
    if (sort === "Bool") {
      scopes = scopes.flatMap((innerScope) =>
        ["true", "false"].map((expression) =>
          new Map(innerScope).set(name, { kind: "value", expression, scope: new Map() }),
        ),
      );
      continue;
    }
    if (sort !== "Idv") throw new TlaUnsupportedError(`the SMT-LIB sort ${sort}`);
    const variable = `X${translation.variableCount++}`;
    variables.push(variable);
    for (const innerScope of scopes) innerScope.set(name, { kind: "variable", name: variable });
  }
  const isUniversal = quantifier === "forall";
  return quantify(
    variables,
    joinFormulas(
      scopes.map((innerScope) => printFormula(args[1], translation, innerScope)),
      isUniversal ? "&" : "|",
    ),
    isUniversal ? "!" : "?",
  );
};

const printRelation = (args: readonly SExpression[], translation: Translation, scope: Scope) =>
  isFormula(args[0], translation, scope)
    ? {
        operator: "<=>",
        sides: args.map((argument) => printFormula(argument, translation, scope)),
      }
    : {
        operator: "=",
        sides: args.map((argument) => printTerm(argument, translation, scope)),
      };

const printFormula = (expression: SExpression, translation: Translation, scope: Scope): string => {
  const [head, args] = splitCall(expression);
  const bound = scope.get(head);
  if (bound?.kind === "value") return printFormula(bound.expression, translation, bound.scope);
  const printAll = () => args.map((argument) => printFormula(argument, translation, scope));
  switch (head) {
    case "true":
    case "false":
      return `$${head}`;
    case "!":
      return printFormula(args[0], translation, scope);
    case "let":
      return printFormula(args[1], translation, bindLet(args, scope));
    case "not":
      return `(~ ${printFormula(args[0], translation, scope)})`;
    case "and":
      return joinFormulas(printAll(), "&");
    case "or":
      return joinFormulas(printAll(), "|");
    case "=>":
      return printAll().reduceRight((right, left) => `(${left} => ${right})`);
    case "ite": {
      const [condition, consequent, alternative] = printAll();
      return `((${condition} => ${consequent}) & ((~ ${condition}) => ${alternative}))`;
    }
    case "=": {
      const relation = printRelation(args, translation, scope);
      return joinFormulas(
        relation.sides
          .slice(1)
          .map((side, index) => `(${relation.sides[index]} ${relation.operator} ${side})`),
        "&",
      );
    }
    case "distinct": {
      const relation = printRelation(args, translation, scope);
      return joinFormulas(
        relation.sides.flatMap((left, index) =>
          relation.sides
            .slice(index + 1)
            .map((right) => `(~ (${left} ${relation.operator} ${right}))`),
        ),
        "&",
      );
    }
    case "forall":
    case "exists":
      return printQuantifier(head, args, translation, scope);
    default:
      if (!translation.predicates.has(head))
        throw new TlaUnsupportedError(`the SMT-LIB formula ${head}`);
      return applyName(
        getName(translation, head),
        args.map((argument) => printTerm(argument, translation, scope)),
      );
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
  for (const command of readExpressions(script)) {
    const [head, args] = splitCall(command);
    if (head === "declare-fun" && args[2] === "Bool")
      translation.predicates.add(getSymbol(args[0]));
    if (head !== "assert") continue;
    const formula = args[0];
    if (formula[0] === "!" && formula[3] === "|Goal|")
      goal = printFormula(getItems(formula[1])[1], translation, new Map());
    else axioms.push(printFormula(formula, translation, new Map()));
  }
  const definitions = [...translation.definitions.values()].map((definition) => definition.axiom);
  return [
    ...[...axioms, ...definitions].map(
      (axiom, index) => `fof(hypothesis_${index}, axiom, ${axiom}).\n`,
    ),
    `fof(goal, conjecture, ${goal ?? "$false"}).\n`,
  ].join("");
};
