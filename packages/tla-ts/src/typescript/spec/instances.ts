import ts from "@typescript/typescript6";
import { type ClassMember, getBuiltClasses, hasModifier } from "../context";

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

export interface CalledMember {
  group: string;
  instance: ClassInstance | undefined;
  target: string;
  name: string;
  isGetter: boolean;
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

const getOwnField = (node: ts.Expression, owner: string | undefined) =>
  ts.isPropertyAccessExpression(node) &&
  (node.expression.kind === ts.SyntaxKind.ThisKeyword ||
    (ts.isIdentifier(node.expression) && node.expression.text === owner)) &&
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
  owner: string | undefined,
): FieldGrowth | undefined => {
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    const field = getOwnField(node.operand, owner);
    return field === undefined ||
      (node.operator !== ts.SyntaxKind.PlusPlusToken &&
        node.operator !== ts.SyntaxKind.MinusMinusToken)
      ? undefined
      : { field, change: node.operator === ts.SyntaxKind.PlusPlusToken ? "larger" : "smaller" };
  }
  if (ts.isBinaryExpression(node)) {
    const field = getOwnField(node.left, owner);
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
  const field = getOwnField(node.expression.expression, owner);
  return field === undefined ? undefined : { field, change: "longer" };
};

const hasDecorator = (node: ts.Node) => hasModifier(node, ts.SyntaxKind.Decorator);

const isBuiltInPlace = (statement: ts.ClassLikeDeclaration, names: ReadonlySet<string>) => {
  const isUntouched = (node: ts.Node, options: { isNested: boolean }): boolean => {
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      const access = node.parent;
      return (
        !options.isNested &&
        ts.isPropertyAccessExpression(access) &&
        !names.has(access.name.text) &&
        !(ts.isCallExpression(access.parent) && access.parent.expression === access)
      );
    }
    const isInner = options.isNested || ts.isFunctionLike(node) || ts.isClassLike(node);
    return (
      ts.forEachChild(node, (child) => !isUntouched(child, { isNested: isInner }) || undefined) !==
      true
    );
  };
  return (
    statement.heritageClauses?.some((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword) !==
      true &&
    statement.members.every((member) =>
      ts.isConstructorDeclaration(member)
        ? member.parameters.every((parameter) => isUntouched(parameter, { isNested: false })) &&
          (member.body === undefined || isUntouched(member.body, { isNested: false }))
        : !ts.isPropertyDeclaration(member) ||
          member.initializer === undefined ||
          isUntouched(member.initializer, { isNested: ts.isFunctionLike(member.initializer) }),
    )
  );
};

const isNamedAtStart = (statement: ts.ClassLikeDeclaration, field: string) => {
  const isNaming = (node: ts.Node): boolean =>
    (ts.isPropertyAccessExpression(node) && node.name.text === field) ||
    (ts.isStringLiteralLike(node) && node.text === field) ||
    (!(ts.isFunctionLike(node) && !ts.isConstructorDeclaration(node)) &&
      ts.forEachChild(node, (child) => isNaming(child) || undefined) === true);
  return isNaming(statement.getSourceFile());
};

const isDeclaredToGrow = (
  statement: ts.ClassLikeDeclaration,
  growth: FieldGrowth,
  isStatic: boolean,
) => {
  const declared = statement.members.filter(
    (member) =>
      member.name !== undefined &&
      (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) &&
      member.name.text === growth.field &&
      hasModifier(member, ts.SyntaxKind.StaticKeyword) === isStatic,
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
export const getEndlessGrowth = (method: ts.MethodDeclaration): string | undefined => {
  const statement = method.parent;
  if (
    !ts.isClassDeclaration(statement) ||
    !ts.isIdentifier(method.name) ||
    method.body === undefined ||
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
  const isStatic = hasModifier(method, ts.SyntaxKind.StaticKeyword);
  const className = statement.name?.text;
  const owner =
    isStatic && className !== undefined && !parameters.has(className) ? className : undefined;
  const growths: FieldGrowth[] = [];
  for (const [index, inner] of method.body.statements.entries()) {
    const returned = ts.isReturnStatement(inner) ? inner.expression : undefined;
    const expression = ts.isExpressionStatement(inner) ? inner.expression : returned;
    const growth = expression && getFieldGrowth(expression, parameters, owner);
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
    growths.every((growth) => isDeclaredToGrow(statement, growth, isStatic)) &&
    (isStatic
      ? !growths.some((growth) => isNamedAtStart(statement, growth.field))
      : isBuiltInPlace(
          statement,
          new Set([method.name.text, ...growths.map((growth) => growth.field)]),
        ))
    ? `makes ${first.field} ${first.change} at each call`
    : undefined;
};

const isPrimitive = (type: ts.Type): boolean =>
  type.isUnion()
    ? type.types.every(isPrimitive)
    : (type.flags &
        (ts.TypeFlags.NumberLike |
          ts.TypeFlags.StringLike |
          ts.TypeFlags.BooleanLike |
          ts.TypeFlags.BigIntLike |
          ts.TypeFlags.Null |
          ts.TypeFlags.Undefined)) !==
      0;

export const TOTAL_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

const PRIMITIVE_OPERATORS = new Set([
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
]);

export const isReadOnly = (member: ClassMember, checker: ts.TypeChecker): boolean => {
  const isPrimitiveNode = (node: ts.Node) => isPrimitive(checker.getTypeAtLocation(node));
  const isOwnField = (node: ts.PropertyAccessExpression) =>
    node.expression.kind === ts.SyntaxKind.ThisKeyword &&
    checker
      .getSymbolAtLocation(node.name)
      ?.declarations?.every(
        (declaration) =>
          (ts.isPropertyDeclaration(declaration) || ts.isParameter(declaration)) &&
          !hasDecorator(declaration),
      ) === true;
  const isLength = (node: ts.PropertyAccessExpression) => {
    const type = checker.getTypeAtLocation(node.expression);
    return (
      node.name.text === "length" &&
      isReading(node.expression) &&
      (checker.isArrayType(type) || checker.isTupleType(type) || isPrimitive(type))
    );
  };
  const isReading = (node: ts.Node): boolean => {
    if (ts.isBinaryExpression(node)) {
      return (
        isReading(node.left) &&
        isReading(node.right) &&
        (TOTAL_OPERATORS.has(node.operatorToken.kind) ||
          (PRIMITIVE_OPERATORS.has(node.operatorToken.kind) &&
            isPrimitiveNode(node.left) &&
            isPrimitiveNode(node.right)))
      );
    }
    if (ts.isPrefixUnaryExpression(node)) {
      return (
        isReading(node.operand) &&
        (node.operator === ts.SyntaxKind.ExclamationToken ||
          (node.operator === ts.SyntaxKind.MinusToken && isPrimitiveNode(node.operand)))
      );
    }
    if (ts.isPropertyAccessExpression(node)) return isOwnField(node) || isLength(node);
    if (ts.isVariableDeclaration(node)) {
      return (
        ts.isIdentifier(node.name) &&
        (node.initializer === undefined || isReading(node.initializer))
      );
    }
    if (ts.isAsExpression(node) || ts.isNonNullExpression(node)) return isReading(node.expression);
    if (ts.isVariableDeclarationList(node)) {
      return (node.flags & ts.NodeFlags.Using) === 0 && node.declarations.every(isReading);
    }
    return (
      ts.isToken(node) ||
      ((ts.isBlock(node) ||
        ts.isReturnStatement(node) ||
        ts.isIfStatement(node) ||
        ts.isExpressionStatement(node) ||
        ts.isVariableStatement(node) ||
        ts.isConditionalExpression(node) ||
        ts.isParenthesizedExpression(node)) &&
        ts.forEachChild(node, (child) => !isReading(child) || undefined) === undefined)
    );
  };
  return (
    !hasDecorator(member.declaration) &&
    !hasModifier(member.node, ts.SyntaxKind.AsyncKeyword) &&
    (ts.isGetAccessorDeclaration(member.node) || member.node.asteriskToken === undefined) &&
    member.node.parameters.every(
      (parameter) =>
        ts.isIdentifier(parameter.name) &&
        (parameter.initializer === undefined || isReading(parameter.initializer)),
    ) &&
    isReading(member.body)
  );
};

export const getClassInstances = (file: ts.SourceFile): ClassInstance[] => {
  const classes = getBuiltClasses(file);
  if (classes.length === 0) return [];
  const taken = new Set<string>();
  const collect = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) taken.add(node.text);
    ts.forEachChild(node, collect);
  };
  collect(file);
  const isPrefixTaken = (prefix: string) => [...taken].some((name) => name.startsWith(prefix));
  const getPrefix = (base: string): string => {
    let prefix = base;
    while (isPrefixTaken(prefix)) prefix = `${prefix}$`;
    return prefix;
  };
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

interface InstanceTextOptions {
  isTyped: boolean;
}

export const getInstanceText = (
  instances: readonly ClassInstance[],
  options: InstanceTextOptions,
) =>
  instances
    .map((instance) => {
      const declarations = instance.parameters.map((parameter) =>
        options.isTyped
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

export const getMethodCode = (binding: string, method: CalledMember) => {
  const member = /^[A-Za-z_$][\w$]*$/.test(method.name)
    ? `${method.target}.${method.name}`
    : `${method.target}[${JSON.stringify(method.name)}]`;
  return method.isGetter
    ? `const ${binding} = () => ${member};`
    : `const ${binding} = (...args) => ${member}(...args);`;
};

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
