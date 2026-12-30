import { TlaUnsupportedError } from "../../errors";
import { CAST_BOOL } from "./format";

type SExpression = string | SExpression[];

type Binding =
  | { kind: "variable"; name: string }
  | { kind: "value"; expression: SExpression; scope: Map<string, Binding> };

interface Definition {
  value: string;
  axiom: string;
}

interface Translation {
  names: Map<string, string>;
  predicates: Set<string>;
  definitions: Map<string, Definition>;
  variableCount: number;
  undoKeys: string[];
  undoPrev: (Binding | undefined)[];
}

const CONNECTIVES = new Set(["true", "false", "not", "and", "or", "=>", "=", "distinct"]);

const VAR_BINDINGS: { kind: "variable"; name: string }[] = Array.from({ length: 256 }, (_, i) => ({
  kind: "variable",
  name: `X${i}`,
}));

const EMPTY_SCOPE = new Map<string, Binding>();
const TRUE_BINDING: Binding = { kind: "value", expression: "true", scope: EMPTY_SCOPE };
const FALSE_BINDING: Binding = { kind: "value", expression: "false", scope: EMPTY_SCOPE };

const skipBalanced = (script: string, startPos: number): number => {
  const len = script.length;
  let i = startPos;
  let depth = 1;
  while (i < len && depth > 0) {
    const c = script.charCodeAt(i);
    if (c === 40) {
      depth++;
      i++;
    } else if (c === 41) {
      depth--;
      i++;
    } else if (c === 124) {
      const close = script.indexOf("|", i + 1);
      i = close !== -1 ? close + 1 : i + 1;
    } else if (c === 59) {
      const nl = script.indexOf("\n", i + 1);
      i = nl === -1 ? len : nl + 1;
    } else {
      i++;
    }
  }
  return i;
};

const readNextCommand = (
  script: string,
  startPos: number,
  translation: Translation,
): { kind: "assert"; formula: SExpression; nextPos: number } | { kind: "done" } => {
  const len = script.length;
  let i = startPos;
  for (;;) {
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
    if (i >= len) return { kind: "done" };
    const first = script.charCodeAt(i);
    if (first !== 40) {
      if (first === 124) {
        const close = script.indexOf("|", i + 1);
        i = close !== -1 ? close + 1 : i + 1;
      } else {
        i++;
        while (i < len) {
          const ch = script.charCodeAt(i);
          if (ch <= 32 || ch === 40 || ch === 41 || ch === 124) break;
          i++;
        }
      }
      continue;
    }
    // Peek command head after '('
    let j = i + 1;
    while (j < len && script.charCodeAt(j) <= 32) j++;
    const ch0 = script.charCodeAt(j);
    // Fast path for "(assert "
    if (
      ch0 === 97 &&
      script.startsWith("assert", j) &&
      j + 6 < len &&
      (script.charCodeAt(j + 6) <= 32 || script.charCodeAt(j + 6) === 40)
    ) {
      const top: SExpression[] = [];
      const open: SExpression[][] = [top];
      i = j + 6;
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
      return { kind: "assert", formula: top[0], nextPos: i };
    }
    // Fast path for "(declare-fun "
    if (
      ch0 === 100 &&
      script.startsWith("declare-fun", j) &&
      j + 11 < len &&
      script.charCodeAt(j + 11) <= 32
    ) {
      let k = j + 11;
      while (k < len && script.charCodeAt(k) <= 32) k++;
      let name: string | undefined;
      if (k < len && script.charCodeAt(k) === 124) {
        const close = script.indexOf("|", k + 1);
        if (close !== -1) {
          name = script.slice(k, close + 1);
          k = close + 1;
        }
      } else if (k < len && script.charCodeAt(k) !== 40) {
        const start = k++;
        while (k < len) {
          const ch = script.charCodeAt(k);
          if (ch <= 32 || ch === 40 || ch === 41 || ch === 124) break;
          k++;
        }
        name = script.slice(start, k);
      }
      // Skip arg sort list "(...)"
      while (k < len && script.charCodeAt(k) <= 32) k++;
      if (k < len && script.charCodeAt(k) === 40) {
        k = skipBalanced(script, k + 1);
        while (k < len && script.charCodeAt(k) <= 32) k++;
        if (
          name !== undefined &&
          script.startsWith("Bool", k) &&
          (k + 4 >= len || script.charCodeAt(k + 4) <= 32 || script.charCodeAt(k + 4) === 41)
        ) {
          translation.predicates.add(name);
        }
      }
      i = skipBalanced(script, k);
      continue;
    }
    // Skip any other top-level command without allocating SExpression arrays
    i = skipBalanced(script, i + 1);
  }
};

const getSymbol = (expression: SExpression) => {
  if (typeof expression === "string") return expression;
  throw new TlaUnsupportedError("an indexed SMT-LIB symbol");
};

const getItems = (expression: SExpression) => {
  if (typeof expression !== "string") return expression;
  throw new TlaUnsupportedError(`the SMT-LIB token ${expression}`);
};

const isAllWord = (s: string): boolean => {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (!((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95)) {
      return false;
    }
  }
  return true;
};

const getName = (translation: Translation, symbol: string) => {
  const known = translation.names.get(symbol);
  if (known !== undefined) return known;
  const clean = isAllWord(symbol) ? symbol : symbol.replace(/\W/g, "_");
  const name = `f${translation.names.size}_${clean}`;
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

const bindLet = (bindingsExpr: SExpression, scope: Map<string, Binding>) => {
  const outerSnapshot = new Map(scope);
  const inner = new Map(scope);
  const bindings = getItems(bindingsExpr);
  for (let i = 0; i < bindings.length; i++) {
    const items = getItems(bindings[i]);
    inner.set(getSymbol(items[0]), { kind: "value", expression: items[1], scope: outerSnapshot });
  }
  return inner;
};

const isFormula = (
  expression: SExpression,
  translation: Translation,
  scope: Map<string, Binding>,
): boolean => {
  let currentExpression = expression;
  let currentScope = scope;
  for (;;) {
    const node = currentExpression;
    const isAtom = typeof node === "string";
    const head = isAtom ? node : getSymbol(node[0]);
    const bound = currentScope.size > 0 ? currentScope.get(head) : undefined;
    if (bound !== undefined && bound.kind === "value") {
      currentExpression = bound.expression;
      currentScope = bound.scope;
      continue;
    }
    if (!isAtom) {
      if (head === "ite") {
        currentExpression = node[2];
        continue;
      }
      if (head === "let") {
        currentScope = bindLet(node[1], currentScope);
        currentExpression = node[2];
        continue;
      }
      if (head === "!") {
        currentExpression = node[1];
        continue;
      }
    }
    return (
      CONNECTIVES.has(head) ||
      head === "forall" ||
      head === "exists" ||
      translation.predicates.has(head)
    );
  }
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

const printTerm = (
  expression: SExpression,
  translation: Translation,
  scope: Map<string, Binding>,
): string => {
  if (typeof expression === "string") {
    if (scope.size > 0) {
      const bound = scope.get(expression);
      if (bound !== undefined)
        return bound.kind === "variable"
          ? bound.name
          : printTerm(bound.expression, translation, bound.scope);
    }
    return getName(translation, expression);
  }
  const head = getSymbol(expression[0]);
  if (scope.size > 0) {
    const bound = scope.get(head);
    if (bound !== undefined)
      return bound.kind === "variable"
        ? bound.name
        : printTerm(bound.expression, translation, bound.scope);
  }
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
  if (argCount === 1) return `${name}(${printTerm(expression[1], translation, scope)})`;
  if (argCount === 2) {
    const a0 = printTerm(expression[1], translation, scope);
    const a1 = printTerm(expression[2], translation, scope);
    return `${name}(${a0},${a1})`;
  }
  const printedArgs: string[] = [];
  printedArgs.length = argCount;
  for (let i = 0; i < argCount; i++)
    printedArgs[i] = printTerm(expression[i + 1], translation, scope);
  return `${name}(${printedArgs.join(",")})`;
};

const printQuantifier = (
  quantifier: "forall" | "exists",
  bindersExpr: SExpression,
  bodyExpr: SExpression,
  translation: Translation,
  scope: Map<string, Binding>,
): string => {
  const binders = getItems(bindersExpr);
  const bLen = binders.length;
  const undoKeys = translation.undoKeys;
  const undoPrev = translation.undoPrev;
  const undoStart = undoKeys.length;
  let v0: string | undefined;
  let v1: string | undefined;
  let variables: string[] | undefined;
  let varCount = 0;
  let boolNames: string[] | undefined;
  for (let i = 0; i < bLen; i++) {
    const binderItems = getItems(binders[i]);
    const name = getSymbol(binderItems[0]);
    const sort = getSymbol(binderItems[1]);
    if (sort === "Bool") {
      if (boolNames === undefined) boolNames = [name];
      else boolNames.push(name);
      continue;
    }
    if (sort !== "Idv") throw new TlaUnsupportedError(`the SMT-LIB sort ${sort}`);
    const varIdx = translation.variableCount++;
    const binding =
      varIdx < VAR_BINDINGS.length
        ? VAR_BINDINGS[varIdx]
        : { kind: "variable" as const, name: `X${varIdx}` };
    if (varCount === 0) v0 = binding.name;
    else if (varCount === 1) v1 = binding.name;
    else {
      if (variables === undefined) variables = [v0!, v1!];
      variables.push(binding.name);
    }
    varCount++;
    undoKeys.push(name);
    undoPrev.push(scope.get(name));
    scope.set(name, binding);
  }
  const qSym = quantifier === "forall" ? "!" : "?";
  let body: string;
  if (boolNames === undefined) {
    body = printFormula(bodyExpr, translation, scope);
  } else {
    const bodies: string[] = [];
    const expandBools = (bIdx: number) => {
      if (bIdx === boolNames!.length) {
        bodies.push(printFormula(bodyExpr, translation, scope));
        return;
      }
      const bName = boolNames![bIdx];
      const prev = scope.get(bName);
      scope.set(bName, TRUE_BINDING);
      expandBools(bIdx + 1);
      scope.set(bName, FALSE_BINDING);
      expandBools(bIdx + 1);
      if (prev === undefined) scope.delete(bName);
      else scope.set(bName, prev);
    };
    expandBools(0);
    body = joinFormulas(bodies, quantifier === "forall" ? "&" : "|");
  }
  for (let u = undoKeys.length - 1; u >= undoStart; u--) {
    const prev = undoPrev[u];
    if (prev === undefined) scope.delete(undoKeys[u]);
    else scope.set(undoKeys[u], prev);
  }
  undoKeys.length = undoStart;
  undoPrev.length = undoStart;
  if (varCount === 0) return body;
  if (varCount === 1) return `(${qSym} [${v0}] : ${body})`;
  if (varCount === 2) return `(${qSym} [${v0},${v1}] : ${body})`;
  return `(${qSym} [${variables!.join(",")}] : ${body})`;
};

const printRelation = (
  expression: readonly SExpression[],
  translation: Translation,
  scope: Map<string, Binding>,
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

const printFormula = (
  expression: SExpression,
  translation: Translation,
  scope: Map<string, Binding>,
): string => {
  if (typeof expression === "string") {
    if (scope.size > 0) {
      const bound = scope.get(expression);
      if (bound !== undefined && bound.kind === "value")
        return printFormula(bound.expression, translation, bound.scope);
    }
    if (expression === "true") return "$true";
    if (expression === "false") return "$false";
    if (!translation.predicates.has(expression))
      throw new TlaUnsupportedError(`the SMT-LIB formula ${expression}`);
    return getName(translation, expression);
  }
  const head = getSymbol(expression[0]);
  if (scope.size > 0) {
    const bound = scope.get(head);
    if (bound !== undefined && bound.kind === "value")
      return printFormula(bound.expression, translation, bound.scope);
  }
  switch (head) {
    case "true":
      return "$true";
    case "false":
      return "$false";
    case "!":
      return printFormula(expression[1], translation, scope);
    case "let":
      return printFormula(expression[2], translation, bindLet(expression[1], scope));
    case "not":
      return `(~ ${printFormula(expression[1], translation, scope)})`;
    case "and":
    case "or": {
      const count = expression.length - 1;
      const op = head === "and" ? "&" : "|";
      if (count === 2) {
        const a = printFormula(expression[1], translation, scope);
        const b = printFormula(expression[2], translation, scope);
        return `(${a} ${op} ${b})`;
      }
      if (count === 1) return printFormula(expression[1], translation, scope);
      if (count === 0) return head === "and" ? "$true" : "$false";
      const items: string[] = [];
      items.length = count;
      for (let i = 0; i < count; i++)
        items[i] = printFormula(expression[i + 1], translation, scope);
      return `(${items.join(` ${op} `)})`;
    }
    case "=>": {
      const count = expression.length - 1;
      if (count === 2) {
        const a = printFormula(expression[1], translation, scope);
        const b = printFormula(expression[2], translation, scope);
        return `(${a} => ${b})`;
      }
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
      if (expression.length === 3) {
        if (isFormula(expression[1], translation, scope)) {
          const a = printFormula(expression[1], translation, scope);
          const b = printFormula(expression[2], translation, scope);
          return `(${a} <=> ${b})`;
        }
        const a = printTerm(expression[1], translation, scope);
        const b = printTerm(expression[2], translation, scope);
        return `(${a} = ${b})`;
      }
      const relation = printRelation(expression, translation, scope);
      const sides = relation.sides;
      const pairs: string[] = [];
      for (let i = 1; i < sides.length; i++) {
        pairs.push(`(${sides[i - 1]} ${relation.operator} ${sides[i]})`);
      }
      return joinFormulas(pairs, "&");
    }
    case "distinct": {
      if (expression.length === 3) {
        if (isFormula(expression[1], translation, scope)) {
          const a = printFormula(expression[1], translation, scope);
          const b = printFormula(expression[2], translation, scope);
          return `(~ (${a} <=> ${b}))`;
        }
        const a = printTerm(expression[1], translation, scope);
        const b = printTerm(expression[2], translation, scope);
        return `(~ (${a} = ${b}))`;
      }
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
      if (argCount === 1) return `${name}(${printTerm(expression[1], translation, scope)})`;
      if (argCount === 2) {
        const a0 = printTerm(expression[1], translation, scope);
        const a1 = printTerm(expression[2], translation, scope);
        return `${name}(${a0},${a1})`;
      }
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
    undoKeys: [],
    undoPrev: [],
  };
  const scope = new Map<string, Binding>();
  const axioms: string[] = [];
  let goal: string | undefined;
  let pos = 0;
  for (;;) {
    const next = readNextCommand(script, pos, translation);
    if (next.kind === "done") break;
    pos = next.nextPos;
    const formula = next.formula;
    if (Array.isArray(formula) && formula[0] === "!" && formula[3] === "|Goal|") {
      goal = printFormula(getItems(formula[1])[1], translation, scope);
    } else {
      axioms.push(printFormula(formula, translation, scope));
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
