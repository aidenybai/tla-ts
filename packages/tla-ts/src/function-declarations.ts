import typescript from "@typescript/typescript6";

interface CodeEdit {
  start: number;
  end: number;
  text: string;
}

const isOuterReference = (node: typescript.Node): boolean =>
  node.kind === typescript.SyntaxKind.ThisKeyword ||
  node.kind === typescript.SyntaxKind.SuperKeyword ||
  typescript.isMetaProperty(node) ||
  (typescript.isIdentifier(node) && node.text === "arguments") ||
  typescript.forEachChild(node, isOuterReference) === true;

const getDeclaredArrow = (statement: typescript.Node) => {
  if (!typescript.isVariableStatement(statement)) return undefined;
  const list = statement.declarationList;
  if ((list.flags & typescript.NodeFlags.Const) === 0 || list.declarations.length !== 1) {
    return undefined;
  }
  const constant = list.declarations[0];
  const arrow = constant.initializer;
  if (constant.type !== undefined || !typescript.isIdentifier(constant.name)) return undefined;
  if (arrow === undefined || !typescript.isArrowFunction(arrow)) return undefined;
  return isOuterReference(arrow) ? undefined : { name: constant.name.text, arrow };
};

/** Turns constant arrow functions into function declarations. Bun's AOT compiler checks at each use that a constant is initialized, but not a declaration. */
export const declareFunctions = (path: string, code: string): string => {
  const source = typescript.createSourceFile(path, code, typescript.ScriptTarget.ESNext);
  const edits: CodeEdit[] = [];
  const visit = (node: typescript.Node): void => {
    const declared = getDeclaredArrow(node);
    if (declared !== undefined && typescript.isVariableStatement(node)) {
      const arrow = declared.arrow;
      const isExported = node.modifiers !== undefined;
      const isAsync = arrow.modifiers !== undefined;
      const parameters = arrow.modifiers?.end ?? arrow.getStart(source);
      const sign = arrow.equalsGreaterThanToken;
      const isBare = /^\s*[^\s(<]/.test(code.slice(parameters, sign.end));
      const isBlock = typescript.isBlock(arrow.body);
      edits.push(
        {
          start: node.getStart(source),
          end: parameters,
          text: `${isExported ? "export " : ""}${isAsync ? "async " : ""}function ${declared.name}${isBare ? "(" : ""}`,
        },
        {
          start: sign.getFullStart(),
          end: arrow.body.getStart(source),
          text: `${isBare ? ")" : ""} ${isBlock ? "" : "{ return ("}`,
        },
      );
      typescript.forEachChild(arrow, visit);
      edits.push({ start: arrow.body.end, end: node.end, text: isBlock ? "" : "); }" });
      return;
    }
    typescript.forEachChild(node, visit);
  };
  visit(source);
  let declaredCode = "";
  let end = 0;
  for (const edit of edits) {
    declaredCode += code.slice(end, edit.start) + edit.text;
    end = edit.end;
  }
  return declaredCode + code.slice(end);
};
