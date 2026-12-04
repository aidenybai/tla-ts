import ts from "@typescript/typescript6";

const getBoundNames = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) =>
        ts.isOmittedExpression(element) ? [] : getBoundNames(element.name),
      );

const getDeclaredNames = (statement: ts.Statement) =>
  (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
  statement.name !== undefined
    ? [statement.name.text]
    : ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.flatMap((declaration) =>
          getBoundNames(declaration.name),
        )
      : [];

const getIdentifiers = (node: ts.Node): string[] =>
  ts.isIdentifier(node)
    ? [node.text]
    : node.getChildren().flatMap((child) => getIdentifiers(child));

const isExportsAssignment = (statement: ts.Statement) =>
  ts.isExpressionStatement(statement) &&
  ts.isBinaryExpression(statement.expression) &&
  statement.expression.left.getText() === "module.exports";

const getPatternText = (pattern: ts.ObjectBindingPattern, needed: ReadonlySet<string>): string => {
  const elements = pattern.elements.flatMap((element) => {
    if (ts.isIdentifier(element.name))
      return needed.has(element.name.text) ? [element.getText()] : [];
    if (!ts.isObjectBindingPattern(element.name)) {
      return getBoundNames(element.name).some((name) => needed.has(name))
        ? [element.getText()]
        : [];
    }
    const inner = getPatternText(element.name, needed);
    return inner === "" ? [] : [`${element.propertyName?.getText() ?? ""}: ${inner}`];
  });
  return elements.length === 0 ? "" : `{ ${elements.join(", ")} }`;
};

export const getShakenSource = (source: string, roots: readonly string[]) => {
  const file = ts.createSourceFile("lib.js", source, ts.ScriptTarget.ESNext, true);
  const declared = new Map<string, number>();
  for (let index = 0; index < file.statements.length; index++) {
    for (const name of getDeclaredNames(file.statements[index])) declared.set(name, index);
  }
  const included = new Uint8Array(file.statements.length);
  let count = 0;
  const needed = new Set<string>();
  const include = (index: number) => {
    if (included[index] === 1) return;
    included[index] = 1;
    count++;
    const statement = file.statements[index];
    const declaration = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations[0]
      : undefined;
    const node =
      declaration !== undefined &&
      ts.isObjectBindingPattern(declaration.name) &&
      declaration.initializer !== undefined
        ? declaration.initializer
        : statement;
    for (const name of getIdentifiers(node)) visit(name);
  };
  const visit = (name: string) => {
    if (needed.has(name)) return;
    needed.add(name);
    const index = declared.get(name);
    if (index !== undefined) include(index);
  };
  const exported = file.statements.flatMap((statement) =>
    isExportsAssignment(statement) &&
    ts.isExpressionStatement(statement) &&
    ts.isBinaryExpression(statement.expression) &&
    ts.isObjectLiteralExpression(statement.expression.right)
      ? statement.expression.right.properties
      : [],
  );
  const byName = new Map(exported.map((property) => [property.name?.getText(), property]));
  const properties = roots.flatMap((root) => {
    const property = byName.get(root);
    return property === undefined ? [] : [property];
  });
  for (const property of properties) {
    for (const name of getIdentifiers(property)) visit(name);
  }
  let size = -1;
  while (size !== count) {
    size = count;
    for (let index = 0; index < file.statements.length; index++) {
      const statement = file.statements[index];
      if (
        getDeclaredNames(statement).length === 0 &&
        !isExportsAssignment(statement) &&
        getIdentifiers(statement).some((name) => needed.has(name) && declared.has(name))
      ) {
        include(index);
      }
    }
  }
  const text = file.statements.flatMap((statement, index) => {
    if (included[index] === 0) return [];
    if (!ts.isVariableStatement(statement)) return [statement.getText()];
    const declaration = statement.declarationList.declarations[0];
    if (
      statement.declarationList.declarations.length !== 1 ||
      !ts.isObjectBindingPattern(declaration.name) ||
      declaration.initializer === undefined
    ) {
      return [statement.getText()];
    }
    const pattern = getPatternText(declaration.name, needed);
    return pattern === "" ? [] : [`const ${pattern} = ${declaration.initializer.getText()};`];
  });
  return `'use strict';\n${text.join("\n")}\nmodule.exports = { ${properties.map((property) => property.getText()).join(", ")} };\n`;
};
