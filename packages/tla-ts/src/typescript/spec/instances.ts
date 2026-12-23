import ts from "@typescript/typescript6";
import { getInstanceMethods, hasModifier, type InstanceMethod } from "../context";

export interface InstanceParameter {
  binding: string;
  name: string;
  isRequired: boolean;
  isSpread: boolean;
}

export interface ClassInstance {
  name: string;
  instance: string;
  thrown: string;
  declaration: ts.ConstructorDeclaration | undefined;
  parameters: InstanceParameter[];
}

export interface LimitedInstance {
  growth: string | undefined;
  states: number;
}

interface FieldGrowth {
  field: string;
  change: "larger" | "smaller" | "longer";
}

const getIntegerValue = (node: ts.Expression): number | undefined => {
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const value = getIntegerValue(node.operand);
    return value === undefined ? undefined : -value;
  }
  return ts.isNumericLiteral(node) && Number.isSafeInteger(Number(node.text))
    ? Number(node.text)
    : undefined;
};

const getOwnField = (node: ts.Expression) =>
  ts.isPropertyAccessExpression(node) &&
  node.expression.kind === ts.SyntaxKind.ThisKeyword &&
  node.questionDotToken === undefined
    ? node.name.text
    : undefined;

const isSettledValue = (node: ts.Expression, parameters: ReadonlySet<string>) =>
  getIntegerValue(node) !== undefined ||
  ts.isStringLiteralLike(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.kind === ts.SyntaxKind.NullKeyword ||
  (ts.isIdentifier(node) && (node.text === "undefined" || parameters.has(node.text)));

const getFieldGrowth = (
  node: ts.Expression,
  parameters: ReadonlySet<string>,
): FieldGrowth | undefined => {
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    const field = getOwnField(node.operand);
    return field === undefined ||
      (node.operator !== ts.SyntaxKind.PlusPlusToken &&
        node.operator !== ts.SyntaxKind.MinusMinusToken)
      ? undefined
      : { field, change: node.operator === ts.SyntaxKind.PlusPlusToken ? "larger" : "smaller" };
  }
  if (ts.isBinaryExpression(node)) {
    const field = getOwnField(node.left);
    const isAdded = node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken;
    const isSubtracted = node.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken;
    const step = getIntegerValue(node.right) ?? 0;
    return field === undefined || step === 0 || !(isAdded || isSubtracted)
      ? undefined
      : { field, change: isAdded === step > 0 ? "larger" : "smaller" };
  }
  if (
    !ts.isCallExpression(node) ||
    node.questionDotToken !== undefined ||
    !ts.isPropertyAccessExpression(node.expression) ||
    node.expression.questionDotToken !== undefined ||
    node.expression.name.text !== "push" ||
    node.arguments.length === 0 ||
    !node.arguments.every((argument) => isSettledValue(argument, parameters))
  ) {
    return undefined;
  }
  const field = getOwnField(node.expression.expression);
  return field === undefined ? undefined : { field, change: "longer" };
};

const hasDecorator = (node: ts.Node) => hasModifier(node, ts.SyntaxKind.Decorator);

const isBuiltInPlace = (statement: ts.ClassLikeDeclaration, names: ReadonlySet<string>) => {
  const isUntouched = (node: ts.Node, isNested: boolean): boolean => {
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      const access = node.parent;
      return (
        !isNested &&
        ts.isPropertyAccessExpression(access) &&
        !names.has(access.name.text) &&
        !(ts.isCallExpression(access.parent) && access.parent.expression === access)
      );
    }
    const isInner = isNested || ts.isFunctionLike(node) || ts.isClassLike(node);
    return ts.forEachChild(node, (child) => !isUntouched(child, isInner) || undefined) !== true;
  };
  return (
    statement.heritageClauses?.some((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword) !==
      true &&
    statement.members.every((member) =>
      ts.isConstructorDeclaration(member)
        ? member.parameters.every((parameter) => isUntouched(parameter, false)) &&
          (member.body === undefined || isUntouched(member.body, false))
        : !ts.isPropertyDeclaration(member) ||
          member.initializer === undefined ||
          isUntouched(member.initializer, ts.isFunctionLike(member.initializer)),
    )
  );
};

const isDeclaredToGrow = (statement: ts.ClassLikeDeclaration, growth: FieldGrowth) => {
  const declared = statement.members.filter(
    (member) =>
      member.name !== undefined &&
      (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) &&
      member.name.text === growth.field &&
      !hasModifier(member, ts.SyntaxKind.StaticKeyword),
  );
  const field = declared.at(0);
  return (
    declared.length === 1 &&
    field !== undefined &&
    ts.isPropertyDeclaration(field) &&
    !hasDecorator(field) &&
    !hasModifier(field, ts.SyntaxKind.AccessorKeyword) &&
    !hasModifier(field, ts.SyntaxKind.DeclareKeyword) &&
    field.initializer !== undefined &&
    (growth.change === "longer"
      ? ts.isArrayLiteralExpression(field.initializer)
      : getIntegerValue(field.initializer) !== undefined)
  );
};

/** What each call of a method does to its instance, where the source proves that no call throws and that calls of it alone never repeat a state. */
export const getEndlessGrowth = (method: InstanceMethod): string | undefined => {
  const statement = method.parent;
  if (
    !ts.isClassDeclaration(statement) ||
    hasDecorator(statement) ||
    hasDecorator(method) ||
    hasModifier(method, ts.SyntaxKind.AsyncKeyword) ||
    method.asteriskToken !== undefined
  ) {
    return undefined;
  }
  const parameters = new Set(
    method.parameters.flatMap((parameter) =>
      ts.isIdentifier(parameter.name) ? [parameter.name.text] : [],
    ),
  );
  if (
    parameters.size !== method.parameters.length ||
    !method.parameters.every(
      (parameter) =>
        parameter.initializer === undefined || isSettledValue(parameter.initializer, parameters),
    )
  ) {
    return undefined;
  }
  const growths: FieldGrowth[] = [];
  for (const [index, inner] of method.body.statements.entries()) {
    const returned = ts.isReturnStatement(inner) ? inner.expression : undefined;
    const expression = ts.isExpressionStatement(inner) ? inner.expression : returned;
    const growth = expression && getFieldGrowth(expression, parameters);
    if (growth !== undefined) growths.push(growth);
    else if (
      !ts.isReturnStatement(inner) ||
      index !== method.body.statements.length - 1 ||
      !(
        returned === undefined ||
        returned.kind === ts.SyntaxKind.ThisKeyword ||
        isSettledValue(returned, parameters)
      )
    ) {
      return undefined;
    }
  }
  const first = growths.find((growth) =>
    growths.every((other) => other.field !== growth.field || other.change === growth.change),
  );
  return first !== undefined &&
    growths.every((growth) => isDeclaredToGrow(statement, growth)) &&
    isBuiltInPlace(statement, new Set([method.name.text, ...growths.map((growth) => growth.field)]))
    ? `makes ${first.field} ${first.change} at each call`
    : undefined;
};

export const getClassInstances = (file: ts.SourceFile): ClassInstance[] => {
  const classes = file.statements.filter(
    (statement): statement is ts.ClassDeclaration & { name: ts.Identifier } =>
      getInstanceMethods(file, statement).length > 0,
  );
  if (classes.length === 0) return [];
  const taken = new Set<string>();
  const collect = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) taken.add(node.text);
    ts.forEachChild(node, collect);
  };
  collect(file);
  const getPrefix = (base: string): string =>
    [...taken].some((name) => name.startsWith(base)) ? getPrefix(`${base}$`) : base;
  return classes.map((statement) => {
    const prefix = getPrefix(`${statement.name.text}$`);
    const constructor = statement.members.find(
      (member): member is ts.ConstructorDeclaration =>
        ts.isConstructorDeclaration(member) && member.body !== undefined,
    );
    const isSpread =
      constructor === undefined
        ? (statement.heritageClauses ?? []).some(
            (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
          )
        : statement.members.some(
            (member) => ts.isConstructorDeclaration(member) && member.body === undefined,
          );
    const instance = {
      name: statement.name.text,
      instance: `${prefix}this`,
      thrown: `${prefix}thrown`,
      declaration: constructor,
      parameters: isSpread
        ? [{ binding: `${prefix}arguments`, name: "arguments", isRequired: true, isSpread: true }]
        : (constructor?.parameters ?? []).flatMap((parameter, index) =>
            parameter.dotDotDotToken === undefined
              ? [
                  {
                    binding: `${prefix}${ts.isIdentifier(parameter.name) ? parameter.name.text : index}`,
                    name: ts.isIdentifier(parameter.name)
                      ? parameter.name.text
                      : `argument ${index + 1}`,
                    isRequired:
                      parameter.questionToken === undefined && parameter.initializer === undefined,
                    isSpread: false,
                  },
                ]
              : [],
          ),
    };
    taken.add(instance.instance);
    taken.add(instance.thrown);
    for (const parameter of instance.parameters) taken.add(parameter.binding);
    return instance;
  });
};

const getParameterType = (instance: ClassInstance, parameter: InstanceParameter) =>
  parameter.isSpread
    ? `ConstructorParameters<typeof ${instance.name}>`
    : `[ConstructorParameters<typeof ${instance.name}>[${instance.parameters.indexOf(parameter)}]]`;

export const getInstanceText = (instances: readonly ClassInstance[], isTyped: boolean) =>
  instances
    .map((instance) => {
      const declarations = instance.parameters.map((parameter) =>
        isTyped
          ? `\nlet ${parameter.binding}: ${getParameterType(instance, parameter)};`
          : `\n/** @type {${getParameterType(instance, parameter)}} */\nlet ${parameter.binding};`,
      );
      const required = instance.parameters.filter((parameter) => parameter.isRequired);
      const constructed = `new ${instance.name}(${instance.parameters
        .map((parameter) =>
          parameter.isSpread ? `...${parameter.binding}` : `${parameter.binding}?.[0]`,
        )
        .join(", ")})`;
      const created =
        instance.parameters.length === 0
          ? constructed
          : `(() => {\n  try {\n    return ${constructed};\n  } catch (error) {\n    globalThis.${instance.thrown} = error;\n    process.exit(0);\n  }\n})()`;
      return `${declarations.join("")}\nlet ${instance.instance} = ${required.length === 0 ? "" : `${required.map((parameter) => `${parameter.binding} === undefined`).join(" || ")} ? undefined : `}${created};`;
    })
    .join("");

export const getMethodCode = (binding: string, instance: string, method: string) =>
  `const ${binding} = (...args) => ${instance}.${method}(...args);`;

export const getConstructedAssumptions = (instances: readonly ClassInstance[]) => {
  const names = instances.flatMap((instance) =>
    instance.parameters.length === 0 ? [] : [instance.name],
  );
  return names.length === 0
    ? []
    : [
        `ASSUME InitialSet # {} \\/ Assert(FALSE, ${JSON.stringify(`tla-ts can't call a method of ${names.join(" or ")}, as every call of ${names.map((name) => `new ${name}`).join(" or ")} throws`)})`,
      ];
};
