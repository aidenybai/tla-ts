import ts from "@typescript/typescript6";
import { hasModifier } from "../context";
import { parseFile } from "../program";
import type { ClassInstance } from "./instances";
import { getUnitsOf } from "./units";

const SK = ts.SyntaxKind;

interface InstanceField {
  name: string;
  key: string;
  isPrivate: boolean;
}

export interface LoweredInstance {
  binding: string;
  file: ts.SourceFile;
  fields: InstanceField[];
  parameters: ReadonlyMap<string, string>;
  methods: ReadonlyMap<string, string>;
}

const isFunctionValue = (node: ts.Expression) =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node);

const isOwningThis = (node: ts.Node) =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isClassLike(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isAccessor(node);

const isPlainMember = (member: ts.ClassElement) =>
  ts.canHaveModifiers(member) &&
  (ts.getModifiers(member) ?? []).every((modifier) =>
    [SK.PublicKeyword, SK.PrivateKeyword, SK.ProtectedKeyword, SK.ReadonlyKeyword].includes(
      modifier.kind,
    ),
  ) &&
  (!ts.canHaveDecorators(member) || ts.getDecorators(member) === undefined);

export const getLoweredInstance = (
  file: ts.SourceFile,
  instance: ClassInstance,
): LoweredInstance | undefined => {
  const classes = file.statements.filter(ts.isClassDeclaration);
  const declaration = classes[0];
  if (
    classes.length !== 1 ||
    declaration.name?.text !== instance.name ||
    declaration.heritageClauses !== undefined ||
    ts.getDecorators(declaration) !== undefined ||
    hasModifier(declaration, SK.AbstractKeyword)
  ) {
    return undefined;
  }
  const properties: { node: ts.PropertyDeclaration; field: InstanceField }[] = [];
  const methods: ts.MethodDeclaration[] = [];
  const names = new Map<string, string>();
  for (const member of declaration.members) {
    if (ts.isSemicolonClassElement(member) || ts.isIndexSignatureDeclaration(member)) continue;
    if (ts.isConstructorDeclaration(member)) continue;
    const isField = ts.isPropertyDeclaration(member);
    if ((!isField && !ts.isMethodDeclaration(member)) || !isPlainMember(member)) return undefined;
    if (!ts.isIdentifier(member.name) && !ts.isPrivateIdentifier(member.name)) return undefined;
    const isPrivate = ts.isPrivateIdentifier(member.name);
    const key = member.name.text;
    const name = `this_${isPrivate ? `own_${key.slice(1)}` : key}`;
    if (!/^\w+$/.test(name) || (names.has(key) && isField)) return undefined;
    names.set(key, name);
    if (!isField) {
      if (member.body !== undefined) methods.push(member);
      continue;
    }
    if (member.initializer !== undefined && isFunctionValue(member.initializer)) return undefined;
    properties.push({ node: member, field: { name, key, isPrivate } });
  }
  const fieldKeys = new Set(properties.map((property) => property.field.key));
  if (
    properties.length === 0 ||
    new Set(names.values()).size !== names.size ||
    instance.parameters.some((parameter) => !/^\w+$/.test(parameter.name)) ||
    methods.some((method) => fieldKeys.has(method.name.getText()))
  ) {
    return undefined;
  }
  const isColliding = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && node.text.startsWith("this_")) ||
    (ts.forEachChild(node, isColliding) ?? false);
  if (isColliding(file)) return undefined;

  const rewrite = (area: ts.Node): string | undefined => {
    const edits: { start: number; end: number; text: string }[] = [];
    const isRewritten = (node: ts.Node, isInner: boolean): boolean => {
      if (node.kind === SK.ThisKeyword) {
        const access = node.parent;
        if (
          isInner ||
          !ts.isPropertyAccessExpression(access) ||
          access.expression !== node ||
          access.questionDotToken !== undefined ||
          ts.isDeleteExpression(access.parent)
        ) {
          return false;
        }
        const name = names.get(access.name.text);
        const isCalled = ts.isCallExpression(access.parent) && access.parent.expression === access;
        if (name === undefined || fieldKeys.has(access.name.text) === isCalled) return false;
        edits.push({ start: access.getStart(file), end: access.end, text: name });
        return true;
      }
      if (node.kind === SK.SuperKeyword) return false;
      if (ts.isPrivateIdentifier(node)) {
        return (
          ts.isPropertyAccessExpression(node.parent) &&
          node.parent.expression.kind === SK.ThisKeyword
        );
      }
      const isOwning = isInner || isOwningThis(node);
      return !(ts.forEachChild(node, (child) => !isRewritten(child, isOwning)) ?? false);
    };
    if (ts.forEachChild(area, (child) => !isRewritten(child, false)) === true) return undefined;
    const start = area.getStart(file);
    return edits.reduceRight(
      (text, edit) => text.slice(0, edit.start - start) + edit.text + text.slice(edit.end - start),
      file.text.slice(start, area.end),
    );
  };

  const lines: string[] = [];
  for (const property of properties) {
    const initializer = property.node.initializer;
    const value = initializer === undefined ? "undefined" : rewrite(initializer);
    if (value === undefined || initializer?.kind === SK.ThisKeyword) return undefined;
    const type = property.node.type;
    lines.push(
      `let ${property.field.name}${type === undefined ? "" : `: ${type.getText(file)}`} = ${value};`,
    );
  }
  const kept = new Map<string, string>();
  for (const method of methods) {
    const parameters = method.parameters.map(rewrite);
    const body = method.body && rewrite(method.body);
    const name = names.get(method.name.getText(file));
    if (
      body === undefined ||
      name === undefined ||
      method.asteriskToken !== undefined ||
      parameters.some((parameter) => parameter === undefined)
    ) {
      continue;
    }
    lines.push(`const ${name} = (${parameters.join(", ")}) => ${body};`);
    kept.set(method.name.getText(file), name);
  }
  const parameters = new Map(
    instance.parameters.map((parameter) => [`this_new_${parameter.name}`, parameter.binding]),
  );
  for (const name of parameters.keys()) lines.push(`let ${name} = undefined;`);
  const appended = new Set([instance.instance, ...parameters.values()]);
  const others = file.statements.filter(
    (statement) =>
      statement !== declaration &&
      !(
        ts.isVariableStatement(statement) &&
        statement.declarationList.declarations.some(
          (inner) => ts.isIdentifier(inner.name) && appended.has(inner.name.text),
        )
      ),
  );
  return {
    binding: instance.instance,
    file: parseFile(
      file.fileName,
      [...others.map((statement) => statement.getText(file)), ...lines].join("\n"),
    ),
    fields: properties.map((property) => property.field),
    parameters,
    methods: kept,
  };
};

const getFieldAccess = (field: InstanceField) =>
  field.isPrivate
    ? `!.privs[CHOOSE i \\in PrivateFieldsAt(o, ${getUnitsOf(field.key)}) : TRUE].value`
    : `!.props[PropBucket(Str(${getUnitsOf(field.key)}))][Str(${getUnitsOf(field.key)})].value`;

export const getInstanceDefinitions = (instance: LoweredInstance) => [
  'PrivateFieldsAt(o, name) == {i \\in DOMAIN o.privs : o.privs[i].kind = "field" /\\ o.privs[i].key.description = name}',
  `HasInstanceFields(o) == ${instance.fields
    .map((field) =>
      field.isPrivate
        ? `Cardinality(PrivateFieldsAt(o, ${getUnitsOf(field.key)})) = 1`
        : `HasProp(o, Str(${getUnitsOf(field.key)}))`,
    )
    .join(" /\\ ")}`,
  `InstanceOf(s, env) == O(s, env.b[${getUnitsOf(instance.binding)}].value)`,
  `InstanceFields(o) == IF ~HasInstanceFields(o) THEN LowerStop("a field that the class doesn't declare") ELSE <<${instance.fields
    .map((field) =>
      field.isPrivate
        ? `o.privs[CHOOSE i \\in PrivateFieldsAt(o, ${getUnitsOf(field.key)}) : TRUE].value`
        : `DataOf(o, Str(${getUnitsOf(field.key)}))`,
    )
    .join(", ")}>>`,
  `WithInstanceFields(s, env, values) == LET o == InstanceOf(s, env) IN [s EXCEPT !.objs = HeapSet(@, env.b[${getUnitsOf(instance.binding)}].value.id, [o EXCEPT ${instance.fields
    .map((field, index) => `${getFieldAccess(field)} = values[${index + 1}]`)
    .join(", ")}])]`,
  `WithoutInstanceFields(s, env) == WithInstanceFields(s, env, <<${instance.fields.map(() => "Undefined").join(", ")}>>)`,
];
