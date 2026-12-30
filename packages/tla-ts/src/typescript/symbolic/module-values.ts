import ts from "@typescript/typescript6";
import { getBoundNames } from "../context";
import type { Scope } from "./interpreter";
import {
  type Binding,
  isMaybeObject,
  JsObject,
  type MemberKey,
  type Property,
  type Stored,
} from "./values";

interface PrimitiveValue {
  kind: "primitive";
}

interface OtherValue {
  kind: "other";
}

interface PlainValue {
  kind: "plain";
  /** The object's own fields that hold primitives. */
  keys: ReadonlySet<MemberKey>;
  isLocked: boolean;
  /** Whether all of its fields hold primitives. */
  isFlat: boolean;
}

interface ModuleVariable {
  binding: Binding;
  value: PrimitiveValue | OtherValue | PlainValue;
}

/** What each variable of the program's modules holds, by its declaration. */
export type ModuleValues = Map<ts.Node, ModuleVariable>;

const isFixedField = (property: Property) =>
  property.kind === "data" && !property.isWritable && !property.isConfigurable;

const isPlain = (object: JsObject) =>
  (object.className === "Object" || object.className === "Array") &&
  object.proxy === undefined &&
  object.host === undefined &&
  object.term === undefined &&
  object.base === undefined;

const readValue = (value: Stored): ModuleVariable["value"] => {
  if (!isMaybeObject(value)) return { kind: "primitive" };
  if (!(value instanceof JsObject) || !isPlain(value)) return { kind: "other" };
  const fields = [...value.properties];
  const keys = fields.flatMap((field) =>
    field[1].kind === "data" && !isMaybeObject(field[1].value) ? [field[0]] : [],
  );
  return {
    kind: "plain",
    keys: new Set(keys),
    isLocked: !value.isExtensible && fields.every((field) => isFixedField(field[1])),
    isFlat: keys.length === fields.length,
  };
};

/** Reads what the variables of the program's modules hold once the modules ran. */
export const readModuleValues = (scopes: ReadonlyMap<ts.SourceFile, Scope>): ModuleValues =>
  new Map(
    [...scopes].flatMap((module) =>
      module[0].statements
        .filter(ts.isVariableStatement)
        .flatMap((statement) => statement.declarationList.declarations)
        .flatMap((declaration) => getBoundNames(declaration.name))
        .flatMap((name): [ts.Node, ModuleVariable][] => {
          const binding = module[1].bindings.get(name.text);
          return binding === undefined
            ? []
            : [[name.parent, { binding, value: readValue(binding.value) }]];
        }),
    ),
  );
