import typescript from "@typescript/typescript6";

const getModuleConstant = (statement: typescript.Statement) => {
  if (!typescript.isVariableStatement(statement)) return undefined;
  const list = statement.declarationList;
  const isConstant = (list.flags & typescript.NodeFlags.Const) !== 0;
  return isConstant && list.declarations.length === 1 ? list.declarations[0] : undefined;
};

/** Turns the arrow functions of a module into function declarations. Bun's AOT compiler checks at each use that a constant is initialized, but not a declaration. */
export const declareFunctions = (path: string, code: string): string => {
  const source = typescript.createSourceFile(path, code, typescript.ScriptTarget.ESNext);
  let declared = "";
  let end = 0;
  for (const statement of source.statements) {
    const constant = getModuleConstant(statement);
    const arrow = constant?.initializer;
    if (constant === undefined || constant.type !== undefined) continue;
    if (arrow === undefined || !typescript.isArrowFunction(arrow)) continue;
    if (!typescript.isIdentifier(constant.name)) continue;
    const start = arrow.modifiers?.end ?? arrow.getStart(source);
    const signature = code.slice(start, arrow.equalsGreaterThanToken.getStart(source)).trim();
    const body = code.slice(arrow.body.getStart(source), arrow.body.end);
    declared += code.slice(end, statement.getStart(source));
    if (typescript.canHaveModifiers(statement) && statement.modifiers) declared += "export ";
    if (arrow.modifiers !== undefined) declared += "async ";
    declared += `function ${constant.name.text}`;
    declared += /^[(<]/.test(signature) ? signature : `(${signature})`;
    declared += typescript.isBlock(arrow.body) ? ` ${body}` : ` { return (${body}); }`;
    end = statement.end;
  }
  return declared + code.slice(end);
};
