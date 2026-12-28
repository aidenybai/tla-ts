import ts from "@typescript/typescript6";

const getMemberName = (node: ts.Node): string | undefined => {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (!ts.isIdentifier(node)) return undefined;
  const parent = node.parent;
  return (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    ts.isJsxAttribute(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isShorthandPropertyAssignment(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isBindingElement(parent)
    ? node.text
    : undefined;
};

export const findMemberNames = (
  files: readonly ts.SourceFile[],
  names: readonly string[],
): string[] => {
  const found = new Set<string>();
  const pending: ts.Node[] = files.filter(
    (file) => !file.isDeclarationFile && !file.fileName.includes("/node_modules/"),
  );
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const name = getMemberName(node);
    if (name !== undefined && names.includes(name)) found.add(name);
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return [...found];
};
