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
  type Locus,
  type Sequent,
} from "./expression";

export type Substitution =
  | { kind: "Shift"; amount: number }
  | { kind: "Local"; count: number; args: Expr[]; location: Locus | undefined }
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

const getIndexAt = (index: number, from: Extract<Expr, { kind: "Ix" }>) =>
  from.index === index ? from : placeAt({ kind: "Ix", index }, from);

const applyIndex = (
  substitution: Substitution,
  index: number,
  from: Extract<Expr, { kind: "Ix" }>,
): Expr => {
  switch (substitution.kind) {
    case "Shift":
      return getIndexAt(index + substitution.amount, from);
    case "Local": {
      const args = substitution.args;
      const parameter = index - substitution.count;
      if (index < 1 || parameter > args.length) return getIndexAt(index, from);
      if (parameter > 0) return placeAt({ kind: "Ix", index: parameter }, from);
      if (args.length === 0) return placeAt({ kind: "Ix", index }, from);
      const operator = placeAt({ kind: "Ix", index: index + args.length }, substitution);
      return placeAt({ kind: "Apply", operator, args }, from);
    }
    case "Cons":
      return index === 1
        ? placeAt(stripProps(substitution.expression), from)
        : applyIndex(substitution.rest, index - 1, from);
    case "Compose":
      return substituteExpr(substitution.outer, applyIndex(substitution.inner, index, from));
    case "Bump":
      return index <= substitution.amount
        ? getIndexAt(index, from)
        : shiftAt(
            substitution.amount,
            0,
            applyIndex(substitution.rest, index - substitution.amount, from),
          );
  }
};

const shiftExprsAt = (amount: number, cutoff: number, expressions: Expr[]): Expr[] => {
  let result: Expr[] | undefined;
  for (let index = 0; index < expressions.length; index++) {
    const mapped = shiftAt(amount, cutoff, expressions[index]);
    if (mapped !== expressions[index]) {
      if (result === undefined) result = expressions.slice();
      result[index] = mapped;
    }
  }
  return result ?? expressions;
};

const shiftDefnAt = (amount: number, cutoff: number, definition: Defn): Defn => {
  switch (definition.kind) {
    case "Recursive":
    case "Operator":
    case "Bpragma":
      return mapDefnBody(definition, (body) => shiftAt(amount, cutoff, body));
    case "Instance": {
      const innerCutoff = cutoff + definition.instance.args.length;
      return {
        ...definition,
        instance: {
          ...definition.instance,
          substitutions: definition.instance.substitutions.map((entry) => ({
            ...entry,
            expression: shiftAt(amount, innerCutoff, entry.expression),
          })),
        },
      };
    }
  }
};

const shiftHypAt = (amount: number, cutoff: number, hyp: Hyp): Hyp => {
  switch (hyp.kind) {
    case "Fresh": {
      if (hyp.domain === undefined) return hyp;
      const domain = shiftAt(amount, cutoff, hyp.domain);
      return domain === hyp.domain ? hyp : { ...hyp, domain };
    }
    case "Flex":
      return hyp;
    case "Defn": {
      const definition = shiftDefnAt(amount, cutoff, hyp.definition);
      return definition === hyp.definition ? hyp : { ...hyp, definition };
    }
    case "Fact": {
      const expression = shiftAt(amount, cutoff, hyp.expression);
      return expression === hyp.expression ? hyp : { ...hyp, expression };
    }
  }
};

const shiftSequentAt = (amount: number, cutoff: number, sequent: Sequent): Sequent => {
  const context = sequent.context;
  let mappedContext: Hyp[] | undefined;
  for (let index = 0; index < context.length; index++) {
    const mapped = shiftHypAt(amount, cutoff + index, context[index]);
    if (mapped !== context[index]) {
      if (mappedContext === undefined) mappedContext = context.slice();
      mappedContext[index] = mapped;
    }
  }
  const active = shiftAt(amount, cutoff + context.length, sequent.active);
  return mappedContext === undefined && active === sequent.active
    ? sequent
    : { context: mappedContext ?? context, active };
};

const shiftAt = (amount: number, cutoff: number, expression: Expr): Expr => {
  switch (expression.kind) {
    case "Internal":
    case "Opaque":
    case "String":
    case "Num":
    case "At":
      return expression;
    case "Ix": {
      if (expression.index <= cutoff || amount === 0) return expression;
      const shifted = expression.index + amount;
      return expression.location === undefined
        ? expression.isAtomic
          ? { kind: "Ix", index: shifted, isAtomic: true }
          : { kind: "Ix", index: shifted }
        : expression.isAtomic
          ? { kind: "Ix", index: shifted, location: expression.location, isAtomic: true }
          : { kind: "Ix", index: shifted, location: expression.location };
    }
    case "Apply": {
      const operator = shiftAt(amount, cutoff, expression.operator);
      const args = shiftExprsAt(amount, cutoff, expression.args);
      if (operator.kind !== "Lambda" && operator.kind !== "Apply" && args.length > 0) {
        return operator === expression.operator && args === expression.args
          ? expression
          : { ...expression, operator, args };
      }
      return placeAt(normalizeApply(operator, args), expression);
    }
    case "Bang": {
      const inner = shiftAt(amount, cutoff, expression.expression);
      const selectors = expression.selectors;
      let mappedSelectors: typeof selectors | undefined;
      for (let index = 0; index < selectors.length; index++) {
        const mapped = mapSelectorArgs(selectors[index], (argument) =>
          shiftAt(amount, cutoff, argument),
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
      const body = shiftAt(amount, cutoff + expression.params.length, expression.body);
      return body === expression.body ? expression : { ...expression, body };
    }
    case "Let": {
      const definitions = expression.definitions;
      let mappedDefs: Defn[] | undefined;
      for (let index = 0; index < definitions.length; index++) {
        const mapped = shiftDefnAt(amount, cutoff + index, definitions[index]);
        if (mapped !== definitions[index]) {
          if (mappedDefs === undefined) mappedDefs = definitions.slice();
          mappedDefs[index] = mapped;
        }
      }
      const body = shiftAt(amount, cutoff + definitions.length, expression.body);
      return mappedDefs === undefined && body === expression.body
        ? expression
        : { ...expression, definitions: mappedDefs ?? definitions, body };
    }
    case "Sequent": {
      const sequent = shiftSequentAt(amount, cutoff, expression.sequent);
      return sequent === expression.sequent ? expression : { ...expression, sequent };
    }
    case "With":
    case "Dot":
    case "Parens": {
      const inner = shiftAt(amount, cutoff, expression.expression);
      return inner === expression.expression ? expression : { ...expression, expression: inner };
    }
    case "If": {
      const condition = shiftAt(amount, cutoff, expression.condition);
      const consequent = shiftAt(amount, cutoff, expression.consequent);
      const alternative = shiftAt(amount, cutoff, expression.alternative);
      return condition === expression.condition &&
        consequent === expression.consequent &&
        alternative === expression.alternative
        ? expression
        : { ...expression, condition, consequent, alternative };
    }
    case "List": {
      const items = shiftExprsAt(amount, cutoff, expression.items);
      return items === expression.items ? expression : { ...expression, items };
    }
    case "Quant":
    case "Fcn": {
      const bounds = mapBoundDomains(expression.bounds, (domain) =>
        shiftAt(amount, cutoff, domain),
      );
      const body = shiftAt(amount, cutoff + expression.bounds.length, expression.body);
      return bounds === expression.bounds && body === expression.body
        ? expression
        : { ...expression, bounds, body };
    }
    case "Tquant": {
      const body = shiftAt(amount, cutoff + expression.names.length, expression.body);
      return body === expression.body ? expression : { ...expression, body };
    }
    case "Choose": {
      const domain = expression.domain && shiftAt(amount, cutoff, expression.domain);
      const body = shiftAt(amount, cutoff + 1, expression.body);
      return domain === expression.domain && body === expression.body
        ? expression
        : { ...expression, domain, body };
    }
    case "SetSt": {
      const domain = shiftAt(amount, cutoff, expression.domain);
      const body = shiftAt(amount, cutoff + 1, expression.body);
      return domain === expression.domain && body === expression.body
        ? expression
        : { ...expression, domain, body };
    }
    case "SetOf": {
      const bounds = mapBoundDomains(expression.bounds, (domain) =>
        shiftAt(amount, cutoff, domain),
      );
      const element = shiftAt(amount, cutoff + expression.bounds.length, expression.element);
      return bounds === expression.bounds && element === expression.element
        ? expression
        : { ...expression, bounds, element };
    }
    case "SetEnum":
    case "Tuple": {
      const elements = shiftExprsAt(amount, cutoff, expression.elements);
      return elements === expression.elements ? expression : { ...expression, elements };
    }
    case "Arrow": {
      const domain = shiftAt(amount, cutoff, expression.domain);
      const range = shiftAt(amount, cutoff, expression.range);
      return domain === expression.domain && range === expression.range
        ? expression
        : { ...expression, domain, range };
    }
    case "FcnApp": {
      const target = shiftAt(amount, cutoff, expression.function);
      const args = shiftExprsAt(amount, cutoff, expression.args);
      return target === expression.function && args === expression.args
        ? expression
        : { ...expression, function: target, args };
    }
    case "Product": {
      const factors = shiftExprsAt(amount, cutoff, expression.factors);
      return factors === expression.factors ? expression : { ...expression, factors };
    }
    case "Rect":
    case "Record": {
      const fields = expression.fields;
      let mappedFields: typeof fields | undefined;
      for (let index = 0; index < fields.length; index++) {
        const field = fields[index];
        const value = shiftAt(amount, cutoff, field.value);
        if (value !== field.value) {
          if (mappedFields === undefined) mappedFields = fields.slice();
          mappedFields[index] = { name: field.name, value };
        }
      }
      return mappedFields === undefined ? expression : { ...expression, fields: mappedFields };
    }
    case "Except": {
      const target = shiftAt(amount, cutoff, expression.function);
      const specs = mapExceptSpecs(expression.specs, (inner) => shiftAt(amount, cutoff, inner));
      return target === expression.function && specs === expression.specs
        ? expression
        : { ...expression, function: target, specs };
    }
    case "Sub":
    case "Tsub":
    case "Fair": {
      const action = shiftAt(amount, cutoff, expression.action);
      const subscript = shiftAt(amount, cutoff, expression.subscript);
      return action === expression.action && subscript === expression.subscript
        ? expression
        : { ...expression, action, subscript };
    }
    case "Case": {
      const arms = expression.arms;
      let mappedArms: typeof arms | undefined;
      for (let index = 0; index < arms.length; index++) {
        const arm = arms[index];
        const condition = shiftAt(amount, cutoff, arm.condition);
        const body = shiftAt(amount, cutoff, arm.body);
        if (condition !== arm.condition || body !== arm.body) {
          if (mappedArms === undefined) mappedArms = arms.slice();
          mappedArms[index] = { condition, body };
        }
      }
      const other = expression.other && shiftAt(amount, cutoff, expression.other);
      return mappedArms === undefined && other === expression.other
        ? expression
        : { ...expression, arms: mappedArms ?? arms, other };
    }
  }
};

export const substituteExprs = (substitution: Substitution, expressions: Expr[]) => {
  if (substitution.kind === "Shift") return shiftExprsAt(substitution.amount, 0, expressions);
  if (substitution.kind === "Bump" && substitution.rest.kind === "Shift") {
    return shiftExprsAt(substitution.rest.amount, substitution.amount, expressions);
  }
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
  if (substitution.kind === "Shift") return shiftHypAt(substitution.amount, 0, hyp);
  if (substitution.kind === "Bump" && substitution.rest.kind === "Shift") {
    return shiftHypAt(substitution.rest.amount, substitution.amount, hyp);
  }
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
  if (substitution.kind === "Shift") return shiftSequentAt(substitution.amount, 0, sequent);
  if (substitution.kind === "Bump" && substitution.rest.kind === "Shift") {
    return shiftSequentAt(substitution.rest.amount, substitution.amount, sequent);
  }
  const [inner, context] = mapAccumulate<Substitution, Hyp, Hyp>(
    substitution,
    sequent.context,
    (current, hyp) => [bumpBy(1, current), substituteHyp(current, hyp)],
  );
  return { context, active: substituteExpr(inner, sequent.active) };
};

export const substituteExpr = (substitution: Substitution, expression: Expr): Expr => {
  if (substitution.kind === "Shift") return shiftAt(substitution.amount, 0, expression);
  if (substitution.kind === "Bump" && substitution.rest.kind === "Shift") {
    return shiftAt(substitution.rest.amount, substitution.amount, expression);
  }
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
      if (operator.kind !== "Lambda" && operator.kind !== "Apply" && args.length > 0) {
        return operator === expression.operator && args === expression.args
          ? expression
          : { ...expression, operator, args };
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
      const [inner, definitions] = mapAccumulate<Substitution, Defn, Defn>(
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
  amount === 0 ? expression : shiftAt(amount, 0, expression);
