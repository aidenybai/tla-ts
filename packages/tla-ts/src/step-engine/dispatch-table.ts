import type { Expression, OperatorDefinition } from "../ast";
import { TlaError } from "../errors";
import type { Environment } from "../evaluate";
import type { Value } from "../values";
import { createField, type Field, getField } from "./heap";

interface ParamId {
  kind: "Param";
  param: number;
}

interface FieldId {
  kind: "Field";
  param: number;
  field: Field;
}

type DispatchId = ParamId | FieldId;

export interface DispatchTable {
  id: DispatchId;
  arms: Expression[];
  ifs: (Expression & { kind: "If" })[];
  ifParents: Int32Array;
  armParents: Int32Array;
}

const getDispatchId = (definition: OperatorDefinition, expression: Expression): DispatchId => {
  const target = expression.kind === "FieldAccess" ? expression.record : expression;
  const param = definition.params.findIndex(
    (item) => target.kind === "Identifier" && item.name === target.name,
  );
  if (param < 0) throw new TlaError(`${definition.name} doesn't dispatch on a parameter`);
  return expression.kind === "FieldAccess"
    ? { kind: "Field", param, field: createField(expression.field) }
    : { kind: "Param", param };
};

const getBound = (definition: OperatorDefinition, condition: Expression) => {
  const bound = condition.kind === "Apply" ? condition.args[1] : undefined;
  if (condition.kind !== "Apply" || condition.operator !== "<=" || bound?.kind !== "Number") {
    throw new TlaError(`${definition.name} doesn't dispatch on an id`);
  }
  return bound.value;
};

const countArms = (expression: Expression): number =>
  expression.kind === "If"
    ? countArms(expression.consequent) + countArms(expression.alternative)
    : 1;

export const createDispatchTable = (definition: OperatorDefinition): DispatchTable | undefined => {
  const root = definition.body;
  if (root.kind !== "If" || root.condition.kind !== "Apply") return undefined;
  const arms: Expression[] = [];
  const armParents: number[] = [];
  const ifs: (Expression & { kind: "If" })[] = [];
  const parents: number[] = [];
  const fill = (expression: Expression, parent: number, low: number, high: number) => {
    if (expression.kind !== "If") {
      for (let id = low; id <= high; id++) {
        arms.push(expression);
        armParents.push(parent);
      }
      return;
    }
    const index = ifs.length;
    ifs.push(expression);
    parents.push(parent);
    const bound = getBound(definition, expression.condition);
    fill(expression.consequent, index, low, Math.min(high, bound));
    fill(expression.alternative, index, Math.max(low, bound + 1), high);
  };
  fill(root, -1, 1, countArms(root));
  return {
    id: getDispatchId(definition, root.condition.args[0]),
    arms,
    ifs,
    ifParents: Int32Array.from(parents),
    armParents: Int32Array.from(armParents),
  };
};

export const getDispatchArm = (environment: Environment, key: string, args: readonly Value[]) => {
  const table =
    environment.callStack === undefined && environment.coverage === undefined
      ? environment.dispatchTables.get(key)
      : undefined;
  if (table === undefined) return undefined;
  const argument = args[table.id.param];
  const id = table.id.kind === "Field" ? getField(argument, table.id.field) : argument;
  return typeof id === "number" && Number.isInteger(id) && id >= 1 && id <= table.arms.length
    ? table.arms[id - 1]
    : undefined;
};
