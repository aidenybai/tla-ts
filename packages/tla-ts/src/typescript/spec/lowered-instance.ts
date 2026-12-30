import ts from "@typescript/typescript6";
import { hasModifier } from "../context";
import { parseFile } from "../program";
import type { ClassInstance } from "./instances";
import { isReference } from "./locals";
import { getUnitsOf } from "./units";

const SyntaxKind = ts.SyntaxKind;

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

const READING_CALLS = new Set(["JSON.stringify", "Object.entries", "Object.keys", "Object.values"]);

const isFunctionValue = (node: ts.Expression) =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node);

const isPlainArrow = (node: ts.Expression | undefined): node is ts.ArrowFunction =>
  node !== undefined && ts.isArrowFunction(node) && node.modifiers === undefined;

const isLiteral = (node: ts.Expression): boolean =>
  ts.isNumericLiteral(node) ||
  ts.isStringLiteral(node) ||
  node.kind === SyntaxKind.TrueKeyword ||
  node.kind === SyntaxKind.FalseKeyword ||
  (ts.isPrefixUnaryExpression(node) &&
    node.operator === SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand));

const isBinding = (node: ts.Identifier) =>
  (ts.isVariableDeclaration(node.parent) ||
    ts.isParameter(node.parent) ||
    ts.isBindingElement(node.parent) ||
    ts.isFunctionDeclaration(node.parent) ||
    ts.isFunctionExpression(node.parent) ||
    ts.isClassExpression(node.parent)) &&
  node.parent.name === node;

export const isWritten = (node: ts.Node): boolean => {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (ts.isBinaryExpression(parent)) {
      return (
        parent.left === current &&
        parent.operatorToken.kind >= SyntaxKind.FirstAssignment &&
        parent.operatorToken.kind <= SyntaxKind.LastAssignment
      );
    }
    if (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) {
      return (
        parent.operator === SyntaxKind.PlusPlusToken ||
        parent.operator === SyntaxKind.MinusMinusToken
      );
    }
    if (ts.isForInStatement(parent) || ts.isForOfStatement(parent))
      return parent.initializer === current;
    if (ts.isDeleteExpression(parent)) return true;
    if (
      !(
        ts.isParenthesizedExpression(parent) ||
        ts.isNonNullExpression(parent) ||
        ts.isAsExpression(parent) ||
        ts.isArrayLiteralExpression(parent) ||
        ts.isObjectLiteralExpression(parent) ||
        ts.isPropertyAssignment(parent) ||
        ts.isSpreadElement(parent) ||
        ts.isSpreadAssignment(parent)
      )
    )
      return false;
    current = parent;
  }
};

const isOwningThis = (node: ts.Node) =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isClassLike(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isAccessor(node);

export const isPlainMember = (member: ts.ClassElement) =>
  ts.canHaveModifiers(member) &&
  (ts.getModifiers(member) ?? []).every((modifier) =>
    [
      SyntaxKind.PublicKeyword,
      SyntaxKind.PrivateKeyword,
      SyntaxKind.ProtectedKeyword,
      SyntaxKind.ReadonlyKeyword,
    ].includes(modifier.kind),
  ) &&
  (!ts.canHaveDecorators(member) || ts.getDecorators(member) === undefined);

export type HeldInstance = Pick<ClassInstance, "instance" | "parameters"> &
  ({ kind: "class"; name: string } | { kind: "object"; object: ts.ObjectLiteralExpression });

interface InstanceMembers {
  properties: {
    initializer: ts.Expression | undefined;
    type: ts.TypeNode | undefined;
    field: InstanceField;
  }[];
  functions: {
    key: string;
    node: ts.MethodDeclaration | ts.AccessorDeclaration | ts.ArrowFunction | ts.FunctionExpression;
  }[];
  getters: Set<string>;
  setters: Set<string>;
  constants: Map<string, string>;
  names: Map<string, string>;
}

export const getModuleInstance = (file: ts.SourceFile): HeldInstance | undefined => {
  const instances = file.statements.flatMap((statement) => {
    if (
      !ts.isVariableStatement(statement) ||
      statement.declarationList.declarations.length !== 1 ||
      (statement.declarationList.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const
    ) {
      return [];
    }
    const declaration = statement.declarationList.declarations[0];
    const value = declaration.initializer;
    return ts.isIdentifier(declaration.name) &&
      value !== undefined &&
      ts.isNewExpression(value) &&
      ts.isIdentifier(value.expression) &&
      !(value.expression.text === "Map" || value.expression.text === "Set")
      ? [
          {
            kind: "class" as const,
            name: value.expression.text,
            instance: declaration.name.text,
            parameters: [],
          },
        ]
      : [];
  });
  return instances.length === 1 ? instances[0] : undefined;
};

const isBaseClass = (statement: ts.Statement): statement is ts.ClassDeclaration =>
  ts.isClassDeclaration(statement) && statement.heritageClauses === undefined;

const getClassMembers = (file: ts.SourceFile, className: string): InstanceMembers | undefined => {
  const classes = file.statements.filter(isBaseClass);
  const declaration = classes[0];
  if (
    classes.length !== 1 ||
    declaration.name?.text !== className ||
    ts.getDecorators(declaration) !== undefined ||
    hasModifier(declaration, SyntaxKind.AbstractKeyword)
  ) {
    return undefined;
  }
  const properties: InstanceMembers["properties"] = [];
  const functions: InstanceMembers["functions"] = [];
  const getters = new Set<string>();
  const constants = new Map<string, string>();
  const names = new Map<string, string>();
  for (const member of declaration.members) {
    if (ts.isSemicolonClassElement(member) || ts.isIndexSignatureDeclaration(member)) continue;
    if (ts.isConstructorDeclaration(member) || ts.isClassStaticBlockDeclaration(member)) continue;
    if (hasModifier(member, SyntaxKind.StaticKeyword)) {
      if (!ts.isPropertyDeclaration(member)) continue;
      const value = member.initializer;
      if (!hasModifier(member, SyntaxKind.ReadonlyKeyword) || value === undefined) return undefined;
      if (ts.isIdentifier(member.name) && isLiteral(value)) {
        constants.set(member.name.text, value.getText(file));
      }
      continue;
    }
    if (ts.isSetAccessorDeclaration(member)) continue;
    const isField = ts.isPropertyDeclaration(member);
    const isGetter = ts.isGetAccessorDeclaration(member);
    if ((!isField && !isGetter && !ts.isMethodDeclaration(member)) || !isPlainMember(member)) {
      return undefined;
    }
    if (!ts.isIdentifier(member.name) && !ts.isPrivateIdentifier(member.name)) return undefined;
    const isPrivate = ts.isPrivateIdentifier(member.name);
    const key = member.name.text;
    const name = `this_${isPrivate ? `own_${key.slice(1)}` : key}`;
    if (!/^\w+$/.test(name) || (names.has(key) && isField)) return undefined;
    names.set(key, name);
    if (isGetter) getters.add(key);
    if (!isField) {
      if (member.body !== undefined) functions.push({ key, node: member });
      continue;
    }
    if (isPlainArrow(member.initializer)) {
      functions.push({ key, node: member.initializer });
      continue;
    }
    if (member.initializer !== undefined && isFunctionValue(member.initializer)) return undefined;
    properties.push({
      initializer: member.initializer,
      type: member.type,
      field: { name, key, isPrivate },
    });
  }
  return { properties, functions, getters, setters: new Set(), constants, names };
};

const getObjectMembers = (object: ts.ObjectLiteralExpression): InstanceMembers | undefined => {
  const properties: InstanceMembers["properties"] = [];
  const functions: InstanceMembers["functions"] = [];
  const getters = new Set<string>();
  const setters = new Set<string>();
  const names = new Map<string, string>();
  for (const member of object.properties) {
    if (
      ts.isSpreadAssignment(member) ||
      !ts.isIdentifier(member.name) ||
      ts.getCombinedModifierFlags(member) !== ts.ModifierFlags.None
    ) {
      return undefined;
    }
    const key = member.name.text;
    if (ts.isSetAccessorDeclaration(member)) {
      setters.add(key);
      continue;
    }
    const name = `this_${key}`;
    if (!/^\w+$/.test(name) || key === "__proto__" || names.has(key)) return undefined;
    names.set(key, name);
    if (ts.isGetAccessorDeclaration(member)) getters.add(key);
    const value = ts.isPropertyAssignment(member)
      ? member.initializer
      : ts.isShorthandPropertyAssignment(member)
        ? member.name
        : member;
    if (
      ts.isMethodDeclaration(value) ||
      ts.isGetAccessorDeclaration(value) ||
      isPlainArrow(value) ||
      (ts.isFunctionExpression(value) && value.modifiers === undefined && value.name === undefined)
    ) {
      functions.push({ key, node: value });
      continue;
    }
    if (isFunctionValue(value)) return undefined;
    properties.push({
      initializer: value,
      type: undefined,
      field: { name, key, isPrivate: false },
    });
  }
  return { properties, functions, getters, setters, constants: new Map(), names };
};

export const getLoweredInstance = (
  file: ts.SourceFile,
  instance: HeldInstance,
): LoweredInstance | undefined => {
  const members =
    instance.kind === "class"
      ? getClassMembers(file, instance.name)
      : getObjectMembers(instance.object);
  if (members === undefined) return undefined;
  const fieldKeys = new Set(members.properties.map((property) => property.field.key));
  const settable = new Set([...fieldKeys, ...members.setters]);
  if (
    members.properties.length === 0 ||
    instance.parameters.some((parameter) => !/^\w+$/.test(parameter.name)) ||
    members.functions.some((method) => fieldKeys.has(method.key))
  ) {
    return undefined;
  }
  const isColliding = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) &&
      (node.text.startsWith("this_") ||
        (instance.kind === "class" && node.text === instance.name && isBinding(node)) ||
        (node.text === instance.instance &&
          isBinding(node) &&
          node.parent.parent.parent.parent !== file))) ||
    (ts.forEachChild(node, isColliding) ?? false);
  const generated = [
    ...members.names.values(),
    ...instance.parameters.map((parameter) => `this_new_${parameter.name}`),
  ];
  if (new Set(generated).size !== generated.length || isColliding(file)) return undefined;

  const isObject = instance.kind === "object";
  const isInstance = (node: ts.Node) =>
    ts.isIdentifier(node) && node.text === instance.instance && isReference(node);
  const isReshaping = (node: ts.Node, options: { isInside: boolean }): boolean => {
    if (isInstance(node) || (options.isInside && node.kind === SyntaxKind.ThisKeyword)) {
      const parent = node.parent;
      return ts.isPropertyAccessExpression(parent)
        ? isWritten(parent) &&
            (ts.isDeleteExpression(parent.parent) || !settable.has(parent.name.text))
        : !ts.isElementAccessExpression(parent) &&
            !(ts.isCallExpression(parent) && READING_CALLS.has(parent.expression.getText(file))) &&
            !ts.isSpreadAssignment(parent);
    }
    const isIn =
      options.isInside ||
      members.functions.some((method) => method.node === node && !ts.isArrowFunction(method.node));
    return ts.forEachChild(node, (child) => isReshaping(child, { isInside: isIn })) ?? false;
  };
  if (isObject && isReshaping(file, { isInside: false })) return undefined;

  const rewrite = (area: ts.Node): string | undefined => {
    const edits: { start: number; end: number; text: string }[] = [];
    const isRewritten = (node: ts.Node, options: { isInner: boolean }): boolean => {
      if (node.kind === SyntaxKind.ThisKeyword || isInstance(node)) {
        const access = node.parent;
        if (
          (options.isInner && node.kind === SyntaxKind.ThisKeyword) ||
          !ts.isPropertyAccessExpression(access) ||
          access.expression !== node ||
          access.questionDotToken !== undefined ||
          ts.isDeleteExpression(access.parent)
        ) {
          return false;
        }
        const key = access.name.text;
        const name = members.names.get(key);
        const isCalled = ts.isCallExpression(access.parent) && access.parent.expression === access;
        const isGetter = members.getters.has(key);
        if (name === undefined || (isGetter || fieldKeys.has(key)) === isCalled) return false;
        if (isGetter && isWritten(access)) return false;
        edits.push({
          start: access.getStart(file),
          end: access.end,
          text: isGetter ? `${name}()` : name,
        });
        return true;
      }
      if (
        instance.kind === "class" &&
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === instance.name
      ) {
        const value = members.constants.get(node.name.text);
        if (value === undefined || isWritten(node)) return false;
        edits.push({
          start: node.getStart(file),
          end: node.end,
          text: `(${value})`,
        });
        return true;
      }
      if (node.kind === SyntaxKind.SuperKeyword) return false;
      if (ts.isPrivateIdentifier(node)) {
        return (
          ts.isPropertyAccessExpression(node.parent) &&
          node.parent.expression.kind === SyntaxKind.ThisKeyword
        );
      }
      const isOwning = options.isInner || isOwningThis(node);
      return !(
        ts.forEachChild(node, (child) => !isRewritten(child, { isInner: isOwning })) ?? false
      );
    };
    if (!isRewritten(area, { isInner: false })) return undefined;
    const start = area.getStart(file);
    return edits.reduceRight(
      (text, edit) => text.slice(0, edit.start - start) + edit.text + text.slice(edit.end - start),
      file.text.slice(start, area.end),
    );
  };

  const lines: string[] = [];
  for (const property of members.properties) {
    const initializer = property.initializer;
    const value = initializer === undefined ? "undefined" : rewrite(initializer);
    if (value === undefined) return undefined;
    const type = property.type;
    lines.push(
      `let ${property.field.name}${type === undefined ? "" : `: ${type.getText(file)}`} = ${value};`,
    );
  }
  const kept = new Map<string, string>();
  for (const entry of members.functions) {
    const parameters = entry.node.parameters.map((parameter) => rewrite(parameter));
    const body = entry.node.body && rewrite(entry.node.body);
    const name = members.names.get(entry.key);
    if (
      body === undefined ||
      name === undefined ||
      entry.node.asteriskToken !== undefined ||
      entry.node.parameters.some((parameter) => parameter.name.getText(file) === "this") ||
      parameters.some((parameter) => parameter === undefined)
    ) {
      continue;
    }
    lines.push(`const ${name} = (${parameters.join(", ")}) => ${body};`);
    kept.set(entry.key, name);
  }
  const parameters = new Map(
    instance.parameters.map((parameter) => [`this_new_${parameter.name}`, parameter.binding]),
  );
  for (const name of parameters.keys()) lines.push(`let ${name} = undefined;`);
  const appended = new Set([instance.instance, ...parameters.values()]);
  const others = file.statements.filter(
    (statement) =>
      !isBaseClass(statement) &&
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
      [...others.map((statement) => rewrite(statement) ?? statement.getText(file)), ...lines].join(
        "\n",
      ),
    ),
    fields: members.properties.map((property) => property.field),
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
