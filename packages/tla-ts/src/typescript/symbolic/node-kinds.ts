import ts from "@typescript/typescript6";

const Kind = ts.SyntaxKind;

export type LinkNode =
  | ts.PropertyAccessExpression
  | ts.ElementAccessExpression
  | ts.CallExpression
  | ts.ParenthesizedExpression
  | ts.NonNullExpression
  | ts.AsExpression
  | ts.SatisfiesExpression;

export type ExpressionNode =
  | LinkNode
  | ts.TypeAssertion
  | ts.Identifier
  | ts.StringLiteralLike
  | ts.NumericLiteral
  | ts.BigIntLiteral
  | ts.BinaryExpression
  | ts.PrefixUnaryExpression
  | ts.PostfixUnaryExpression
  | ts.ConditionalExpression
  | ts.ArrowFunction
  | ts.FunctionExpression
  | ts.ClassExpression
  | ts.ObjectLiteralExpression
  | ts.ArrayLiteralExpression
  | ts.TaggedTemplateExpression
  | ts.TemplateExpression
  | ts.NewExpression
  | ts.TypeOfExpression
  | ts.VoidExpression
  | ts.DeleteExpression
  | ts.RegularExpressionLiteral
  | ts.MetaProperty
  | ts.TrueLiteral
  | ts.FalseLiteral
  | ts.NullLiteral
  | ts.ThisExpression;

export type StatementNode =
  | ts.ExpressionStatement
  | ts.VariableStatement
  | ts.ReturnStatement
  | ts.IfStatement
  | ts.Block
  | ts.ThrowStatement
  | ts.TryStatement
  | ts.ForStatement
  | ts.ForOfStatement
  | ts.ForInStatement
  | ts.WhileStatement
  | ts.DoStatement
  | ts.SwitchStatement
  | ts.LabeledStatement
  | ts.BreakStatement
  | ts.ContinueStatement
  | ts.ClassDeclaration
  | ts.ExportAssignment
  | ts.FunctionDeclaration
  | ts.WithStatement
  | ts.EmptyStatement
  | ts.ImportDeclaration
  | ts.ExportDeclaration;

const LINKS: readonly LinkNode["kind"][] = [
  Kind.PropertyAccessExpression,
  Kind.ElementAccessExpression,
  Kind.CallExpression,
  Kind.ParenthesizedExpression,
  Kind.NonNullExpression,
  Kind.AsExpression,
  Kind.SatisfiesExpression,
];

const LINK_KINDS: ReadonlySet<ts.SyntaxKind> = new Set(LINKS);

const EXPRESSION_KINDS: ReadonlySet<ts.SyntaxKind> = new Set<ExpressionNode["kind"]>([
  ...LINKS,
  Kind.TypeAssertionExpression,
  Kind.Identifier,
  Kind.StringLiteral,
  Kind.NoSubstitutionTemplateLiteral,
  Kind.NumericLiteral,
  Kind.BigIntLiteral,
  Kind.BinaryExpression,
  Kind.PrefixUnaryExpression,
  Kind.PostfixUnaryExpression,
  Kind.ConditionalExpression,
  Kind.ArrowFunction,
  Kind.FunctionExpression,
  Kind.ClassExpression,
  Kind.ObjectLiteralExpression,
  Kind.ArrayLiteralExpression,
  Kind.TaggedTemplateExpression,
  Kind.TemplateExpression,
  Kind.NewExpression,
  Kind.TypeOfExpression,
  Kind.VoidExpression,
  Kind.DeleteExpression,
  Kind.RegularExpressionLiteral,
  Kind.MetaProperty,
  Kind.TrueKeyword,
  Kind.FalseKeyword,
  Kind.NullKeyword,
  Kind.ThisKeyword,
]);

const STATEMENT_KINDS: ReadonlySet<ts.SyntaxKind> = new Set<StatementNode["kind"]>([
  Kind.ExpressionStatement,
  Kind.VariableStatement,
  Kind.ReturnStatement,
  Kind.IfStatement,
  Kind.Block,
  Kind.ThrowStatement,
  Kind.TryStatement,
  Kind.ForStatement,
  Kind.ForOfStatement,
  Kind.ForInStatement,
  Kind.WhileStatement,
  Kind.DoStatement,
  Kind.SwitchStatement,
  Kind.LabeledStatement,
  Kind.BreakStatement,
  Kind.ContinueStatement,
  Kind.ClassDeclaration,
  Kind.ExportAssignment,
  Kind.FunctionDeclaration,
  Kind.WithStatement,
  Kind.EmptyStatement,
  Kind.ImportDeclaration,
  Kind.ExportDeclaration,
]);

export const isLinkNode = (node: ts.Expression): node is LinkNode => LINK_KINDS.has(node.kind);

export const isExpressionNode = (node: ts.Expression): node is ExpressionNode =>
  EXPRESSION_KINDS.has(node.kind);

export const isStatementNode = (node: ts.Statement): node is StatementNode =>
  STATEMENT_KINDS.has(node.kind);
