import ts from "@typescript/typescript6";

const Kind = ts.SyntaxKind;

/** Whether the function around an index compares it to a bound with > or <=, which lets the index equal the bound. */
export const hasLooseCheck = (
  index: ts.Expression,
  isBound: (node: ts.Node) => boolean,
): boolean => {
  const owner = ts.findAncestor(index, ts.isFunctionLike);
  const text = index.getText();
  const visit = (node: ts.Node): boolean => {
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      const isLeft = node.left.getText() === text && isBound(node.right);
      const isRight = node.right.getText() === text && isBound(node.left);
      if (
        (isLeft && (operator === Kind.GreaterThanToken || operator === Kind.LessThanEqualsToken)) ||
        (isRight && (operator === Kind.LessThanToken || operator === Kind.GreaterThanEqualsToken))
      ) {
        return true;
      }
    }
    return ts.forEachChild(node, visit) === true;
  };
  return owner !== undefined && visit(owner);
};
