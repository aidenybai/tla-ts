import { TlaProofError } from "../errors";
import {
  placeAt,
  mapAccumulate,
  mapBoundDomains,
  mapDefnBody,
  mapExceptSpecs,
  mapSelectorArgs,
  stripProps,
  type Bound,
  type Defn,
  type Expr,
  type ExprCore,
  type Hyp,
  type Sequent,
} from "./expression";

export type Substitution =
  | { kind: "Shift"; amount: number }
  | { kind: "Cons"; expression: Expr; rest: Substitution }
  | { kind: "Compose"; outer: Substitution; inner: Substitution }
  | { kind: "Bump"; amount: number; rest: Substitution };

export const shift = (amount: number): Substitution => ({ kind: "Shift", amount });

export const consSubstitution = (expression: Expr, rest: Substitution): Substitution => ({
  kind: "Cons",
  expression,
  rest,
});

export const consAll = (expressions: Expr[], rest: Substitution) =>
  expressions.reduce((inner, expression) => consSubstitution(expression, inner), rest);

export const bumpBy = (amount: number, substitution: Substitution): Substitution =>
  amount === 0 || (substitution.kind === "Shift" && substitution.amount === 0)
    ? substitution
    : substitution.kind === "Bump"
      ? { kind: "Bump", amount: substitution.amount + amount, rest: substitution.rest }
      : { kind: "Bump", amount, rest: substitution };

const applyIndex = (substitution: Substitution, index: number, from: Expr): Expr => {
  switch (substitution.kind) {
    case "Shift": {
      const shifted = substitution.amount + index;
      return from.kind === "Ix" && from.index === shifted
        ? from
        : placeAt({ kind: "Ix", index: shifted }, from);
    }
    case "Cons":
      return index === 1
        ? placeAt(stripProps(substitution.expression), from)
        : applyIndex(substitution.rest, index - 1, from);
    case "Compose":
      return substituteExpr(substitution.outer, applyIndex(substitution.inner, index, from));
    case "Bump":
      return index <= substitution.amount
        ? from.kind === "Ix" && from.index === index
          ? from
          : placeAt({ kind: "Ix", index }, from)
        : substituteExpr(
            shift(substitution.amount),
            applyIndex(substitution.rest, index - substitution.amount, from),
          );
  }
};

export const substituteExprs = (substitution: Substitution, expressions: Expr[]) => {
  let result: Expr[] | undefined;
  for (let index = 0; index < expressions.length; index++) {
    const mapped = substituteExpr(substitution, expressions[index]);
    if (mapped !== expressions[index]) {
      if (result === undefined) result = expressions.slice();
      result[index] = mapped;
    }
  }
  return result ?? expressions;
};

export const normalizeApply = (operator: Expr, args: Expr[]): ExprCore => {
  if (operator.kind === "Lambda") {
    if (operator.params.length !== args.length) throw new TlaProofError("Arity mismatch");
    return stripProps(substituteExpr(consAll(args, shift(0)), operator.body));
  }
  if (operator.kind === "Apply") {
    return { kind: "Apply", operator: operator.operator, args: [...operator.args, ...args] };
  }
  return args.length === 0 ? stripProps(operator) : { kind: "Apply", operator, args };
};

export const substituteBounds = (
  substitution: Substitution,
  bounds: Bound[],
): [Substitution, Bound[]] => [
  bumpBy(bounds.length, substitution),
  mapBoundDomains(bounds, (domain) => substituteExpr(substitution, domain)),
];

export const substituteDefn = (substitution: Substitution, definition: Defn): Defn => {
  switch (definition.kind) {
    case "Recursive":
    case "Operator":
    case "Bpragma":
      return mapDefnBody(definition, (body) => substituteExpr(substitution, body));
    case "Instance": {
      const inner = bumpBy(definition.instance.args.length, substitution);
      return {
        ...definition,
        instance: {
          ...definition.instance,
          substitutions: definition.instance.substitutions.map((entry) => ({
            ...entry,
            expression: substituteExpr(inner, entry.expression),
          })),
        },
      };
    }
  }
};

export const substituteHyp = (substitution: Substitution, hyp: Hyp): Hyp => {
  switch (hyp.kind) {
    case "Fresh":
      return hyp.domain ? { ...hyp, domain: substituteExpr(substitution, hyp.domain) } : hyp;
    case "Flex":
      return hyp;
    case "Defn":
      return { ...hyp, definition: substituteDefn(substitution, hyp.definition) };
    case "Fact":
      return { ...hyp, expression: substituteExpr(substitution, hyp.expression) };
  }
};

export const substituteSequent = (substitution: Substitution, sequent: Sequent): Sequent => {
  const [inner, context] = mapAccumulate(substitution, sequent.context, (current, hyp) => [
    bumpBy(1, current),
    substituteHyp(current, hyp),
  ]);
  return { context, active: substituteExpr(inner, sequent.active) };
};

export const substituteExpr = (substitution: Substitution, expression: Expr): Expr => {
  switch (expression.kind) {
    case "Internal":
    case "Opaque":
    case "String":
    case "Num":
    case "At":
      return expression;
    case "Ix":
      return applyIndex(substitution, expression.index, expression);
    case "Apply": {
      const operator = substituteExpr(substitution, expression.operator);
      const args = substituteExprs(substitution, expression.args);
      if (
        operator === expression.operator &&
        args === expression.args &&
        operator.kind !== "Lambda" &&
        operator.kind !== "Apply" &&
        args.length > 0
      ) {
        return expression;
      }
      return placeAt(normalizeApply(operator, args), expression);
    }
    case "Bang": {
      const inner = substituteExpr(substitution, expression.expression);
      const selectors = expression.selectors;
      let mappedSelectors: typeof selectors | undefined;
      for (let index = 0; index < selectors.length; index++) {
        const mapped = mapSelectorArgs(selectors[index], (argument) =>
          substituteExpr(substitution, argument),
        );
        if (mapped !== selectors[index]) {
          if (mappedSelectors === undefined) mappedSelectors = selectors.slice();
          mappedSelectors[index] = mapped;
        }
      }
      return inner === expression.expression && mappedSelectors === undefined
        ? expression
        : { ...expression, expression: inner, selectors: mappedSelectors ?? selectors };
    }
    case "Lambda": {
      const body = substituteExpr(bumpBy(expression.params.length, substitution), expression.body);
      return body === expression.body ? expression : { ...expression, body };
    }
    case "Let": {
      const [inner, definitions] = mapAccumulate(
        substitution,
        expression.definitions,
        (current, definition) => [bumpBy(1, current), substituteDefn(current, definition)],
      );
      const body = substituteExpr(inner, expression.body);
      return { ...expression, definitions, body };
    }
    case "Sequent":
      return { ...expression, sequent: substituteSequent(substitution, expression.sequent) };
    case "With":
    case "Dot":
    case "Parens": {
      const inner = substituteExpr(substitution, expression.expression);
      return inner === expression.expression ? expression : { ...expression, expression: inner };
    }
    case "If": {
      const condition = substituteExpr(substitution, expression.condition);
      const consequent = substituteExpr(substitution, expression.consequent);
      const alternative = substituteExpr(substitution, expression.alternative);
      return condition === expression.condition &&
        consequent === expression.consequent &&
        alternative === expression.alternative
        ? expression
        : { ...expression, condition, consequent, alternative };
    }
    case "List": {
      const items = substituteExprs(substitution, expression.items);
      return items === expression.items ? expression : { ...expression, items };
    }
    case "Quant":
    case "Fcn": {
      const [inner, bounds] = substituteBounds(substitution, expression.bounds);
      const body = substituteExpr(inner, expression.body);
      return bounds === expression.bounds && body === expression.body
        ? expression
        : { ...expression, bounds, body };
    }
    case "Tquant": {
      const body = substituteExpr(bumpBy(expression.names.length, substitution), expression.body);
      return body === expression.body ? expression : { ...expression, body };
    }
    case "Choose": {
      const domain = expression.domain && substituteExpr(substitution, expression.domain);
      const body = substituteExpr(bumpBy(1, substitution), expression.body);
      return domain === expression.domain && body === expression.body
        ? expression
        : { ...expression, domain, body };
    }
    case "SetSt": {
      const domain = substituteExpr(substitution, expression.domain);
      const body = substituteExpr(bumpBy(1, substitution), expression.body);
      return domain === expression.domain && body === expression.body
        ? expression
        : { ...expression, domain, body };
    }
    case "SetOf": {
      const [inner, bounds] = substituteBounds(substitution, expression.bounds);
      const element = substituteExpr(inner, expression.element);
      return bounds === expression.bounds && element === expression.element
        ? expression
        : { ...expression, bounds, element };
    }
    case "SetEnum":
    case "Tuple": {
      const elements = substituteExprs(substitution, expression.elements);
      return elements === expression.elements ? expression : { ...expression, elements };
    }
    case "Arrow": {
      const domain = substituteExpr(substitution, expression.domain);
      const range = substituteExpr(substitution, expression.range);
      return domain === expression.domain && range === expression.range
        ? expression
        : { ...expression, domain, range };
    }
    case "FcnApp": {
      const target = substituteExpr(substitution, expression.function);
      const args = substituteExprs(substitution, expression.args);
      return target === expression.function && args === expression.args
        ? expression
        : { ...expression, function: target, args };
    }
    case "Product": {
      const factors = substituteExprs(substitution, expression.factors);
      return factors === expression.factors ? expression : { ...expression, factors };
    }
    case "Rect":
    case "Record": {
      const fields = expression.fields;
      let mappedFields: typeof fields | undefined;
      for (let index = 0; index < fields.length; index++) {
        const field = fields[index];
        const value = substituteExpr(substitution, field.value);
        if (value !== field.value) {
          if (mappedFields === undefined) mappedFields = fields.slice();
          mappedFields[index] = { name: field.name, value };
        }
      }
      return mappedFields === undefined ? expression : { ...expression, fields: mappedFields };
    }
    case "Except": {
      const target = substituteExpr(substitution, expression.function);
      const specs = mapExceptSpecs(expression.specs, (inner) =>
        substituteExpr(substitution, inner),
      );
      return target === expression.function && specs === expression.specs
        ? expression
        : { ...expression, function: target, specs };
    }
    case "Sub":
    case "Tsub":
    case "Fair": {
      const action = substituteExpr(substitution, expression.action);
      const subscript = substituteExpr(substitution, expression.subscript);
      return action === expression.action && subscript === expression.subscript
        ? expression
        : { ...expression, action, subscript };
    }
    case "Case": {
      const arms = expression.arms;
      let mappedArms: typeof arms | undefined;
      for (let index = 0; index < arms.length; index++) {
        const arm = arms[index];
        const condition = substituteExpr(substitution, arm.condition);
        const body = substituteExpr(substitution, arm.body);
        if (condition !== arm.condition || body !== arm.body) {
          if (mappedArms === undefined) mappedArms = arms.slice();
          mappedArms[index] = { condition, body };
        }
      }
      const other = expression.other && substituteExpr(substitution, expression.other);
      return mappedArms === undefined && other === expression.other
        ? expression
        : { ...expression, arms: mappedArms ?? arms, other };
    }
  }
};

export const shiftExpr = (amount: number, expression: Expr) =>
  amount === 0 ? expression : substituteExpr(shift(amount), expression);
