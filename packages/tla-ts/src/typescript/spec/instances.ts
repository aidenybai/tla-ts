import ts from "@typescript/typescript6";
import { getInstanceMethods } from "../context";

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
