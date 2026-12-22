import ts from "@typescript/typescript6";
import { getComponentNames, importsReact, isComponentClass, isExoticCall } from "../context";

export interface ComponentExport {
  name: string;
  wrapper: string;
}

export const getComponentExports = (file: ts.SourceFile): ComponentExport[] =>
  file.statements
    .flatMap((statement) => getComponentNames(file, statement))
    .map((name) => ({ name, wrapper: `${name}$component` }));

export const getUnnamedComponentNotes = (file: ts.SourceFile) =>
  importsReact(file)
    ? file.statements.flatMap((statement) =>
        (ts.isExportAssignment(statement) && isExoticCall(statement.expression)) ||
        (ts.isClassDeclaration(statement) &&
          statement.name === undefined &&
          isComponentClass(file, statement))
          ? [
              "tla-ts renders no default export: it's a React component without a name, so bind it to a const first",
            ]
          : [],
      )
    : [];

export const getComponentText = (components: readonly ComponentExport[], isTyped: boolean) => {
  if (components.length === 0) return "";
  const wrappers = components.map((component) => {
    const name = component.name;
    const wrapper = component.wrapper;
    const taken = `import("react").ComponentPropsWithoutRef<typeof ${name}>`;
    const props = `[Exclude<keyof ${taken}, "key" | "ref">] extends [never] ? undefined : Omit<${taken}, "key" | "ref">`;
    const element = `$tlaTsWrapComponent(${name}${isTyped ? ' as import("react").ElementType' : ""}, props)`;
    const written = isTyped
      ? `export const ${wrapper} = (props: ${props}): import("react").ReactElement => ${element};`
      : `/** @type {(props: ${props}) => import("react").ReactElement} */\nexport const ${wrapper} = (props) => ${element};`;
    return `\n${written}\nObject.defineProperty(${wrapper}, "name", { value: ${JSON.stringify(name)} });`;
  });
  return `\nimport { createElement as $tlaTsWrapComponent } from "react";${wrappers.join("")}`;
};
