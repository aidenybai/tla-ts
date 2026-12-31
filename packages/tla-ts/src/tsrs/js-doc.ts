import {
  getCombinedModifierFlags as getWrittenModifierFlags,
  isAssignmentOperator,
  isLeftHandSideExpression,
  ModifierFlags,
  NodeFlags,
  SyntaxKind,
} from "tsrs/ast";
import { SourceFile, SyntaxNode } from "./nodes";

const JS_DOC_MODIFIERS = new Map<SyntaxKind, ModifierFlags>([
  [SyntaxKind.JSDocPublicTag, ModifierFlags.Public],
  [SyntaxKind.JSDocPrivateTag, ModifierFlags.Private],
  [SyntaxKind.JSDocProtectedTag, ModifierFlags.Protected],
  [SyntaxKind.JSDocReadonlyTag, ModifierFlags.Readonly],
  [SyntaxKind.JSDocOverrideTag, ModifierFlags.Override],
]);

const DOCUMENTED_KINDS = new Set<SyntaxKind>([
  SyntaxKind.ArrowFunction,
  SyntaxKind.BinaryExpression,
  SyntaxKind.Block,
  SyntaxKind.BreakStatement,
  SyntaxKind.CallSignature,
  SyntaxKind.CaseClause,
  SyntaxKind.ClassDeclaration,
  SyntaxKind.ClassExpression,
  SyntaxKind.ClassStaticBlockDeclaration,
  SyntaxKind.Constructor,
  SyntaxKind.ConstructorType,
  SyntaxKind.ConstructSignature,
  SyntaxKind.ContinueStatement,
  SyntaxKind.DebuggerStatement,
  SyntaxKind.DoStatement,
  SyntaxKind.ElementAccessExpression,
  SyntaxKind.EmptyStatement,
  SyntaxKind.EndOfFile,
  SyntaxKind.EnumDeclaration,
  SyntaxKind.EnumMember,
  SyntaxKind.ExportAssignment,
  SyntaxKind.ExportDeclaration,
  SyntaxKind.ExportSpecifier,
  SyntaxKind.ExpressionStatement,
  SyntaxKind.ForInStatement,
  SyntaxKind.ForOfStatement,
  SyntaxKind.ForStatement,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.FunctionExpression,
  SyntaxKind.FunctionType,
  SyntaxKind.GetAccessor,
  SyntaxKind.Identifier,
  SyntaxKind.IfStatement,
  SyntaxKind.ImportDeclaration,
  SyntaxKind.ImportEqualsDeclaration,
  SyntaxKind.IndexSignature,
  SyntaxKind.InterfaceDeclaration,
  SyntaxKind.JSDocSignature,
  SyntaxKind.LabeledStatement,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.MethodSignature,
  SyntaxKind.ModuleDeclaration,
  SyntaxKind.NamedTupleMember,
  SyntaxKind.NamespaceExportDeclaration,
  SyntaxKind.ObjectLiteralExpression,
  SyntaxKind.Parameter,
  SyntaxKind.ParenthesizedExpression,
  SyntaxKind.PropertyAccessExpression,
  SyntaxKind.PropertyAssignment,
  SyntaxKind.PropertyDeclaration,
  SyntaxKind.PropertySignature,
  SyntaxKind.ReturnStatement,
  SyntaxKind.SemicolonClassElement,
  SyntaxKind.SetAccessor,
  SyntaxKind.ShorthandPropertyAssignment,
  SyntaxKind.SpreadAssignment,
  SyntaxKind.SwitchStatement,
  SyntaxKind.ThrowStatement,
  SyntaxKind.TryStatement,
  SyntaxKind.TypeAliasDeclaration,
  SyntaxKind.TypeParameter,
  SyntaxKind.VariableDeclaration,
  SyntaxKind.VariableStatement,
  SyntaxKind.WhileStatement,
  SyntaxKind.WithStatement,
]);

const getNode = (value: unknown) => (value instanceof SyntaxNode ? value : undefined);

const getNodes = (value: unknown): SyntaxNode[] => (Array.isArray(value) ? value : []);

const getParent = (node: SyntaxNode | undefined) => getNode(node?.parent);

const isVariableLike = (node: SyntaxNode) =>
  node.kind === SyntaxKind.BindingElement ||
  node.kind === SyntaxKind.EnumMember ||
  node.kind === SyntaxKind.Parameter ||
  node.kind === SyntaxKind.PropertyAssignment ||
  node.kind === SyntaxKind.PropertyDeclaration ||
  node.kind === SyntaxKind.PropertySignature ||
  node.kind === SyntaxKind.ShorthandPropertyAssignment ||
  node.kind === SyntaxKind.VariableDeclaration;

const getAssignment = (node: SyntaxNode | undefined) => {
  const left = node?.kind === SyntaxKind.BinaryExpression ? getNode(node.left) : undefined;
  const operator = getNode(node?.operatorToken)?.kind;
  return left !== undefined &&
    operator !== undefined &&
    isAssignmentOperator(operator) &&
    isLeftHandSideExpression(Object(left))
    ? { left, operator, right: getNode(node?.right) }
    : undefined;
};

const getSingleVariable = (node: SyntaxNode) =>
  node.kind === SyntaxKind.VariableStatement
    ? getNodes(getNode(node.declarationList)?.declarations).at(0)
    : undefined;

const getSingleInitializer = (node: SyntaxNode) =>
  node.kind === SyntaxKind.VariableStatement
    ? getSingleVariable(node)?.initializer
    : node.kind === SyntaxKind.PropertyDeclaration || node.kind === SyntaxKind.PropertyAssignment
      ? node.initializer
      : undefined;

const isDefaultedAssignment = (node: SyntaxNode) => {
  const assignment =
    node.kind === SyntaxKind.ExpressionStatement
      ? getAssignment(getNode(node.expression))
      : undefined;
  const operator = getNode(assignment?.right?.operatorToken)?.kind;
  return (
    assignment?.operator === SyntaxKind.EqualsToken &&
    (assignment.left.kind === SyntaxKind.PropertyAccessExpression ||
      assignment.left.kind === SyntaxKind.ElementAccessExpression) &&
    (operator === SyntaxKind.BarBarToken || operator === SyntaxKind.QuestionQuestionToken)
  );
};

const getNextCommentLocation = (node: SyntaxNode) => {
  const parent = getParent(node);
  if (parent === undefined) return undefined;
  if (
    parent.kind === SyntaxKind.PropertyAssignment ||
    parent.kind === SyntaxKind.ExportAssignment ||
    parent.kind === SyntaxKind.PropertyDeclaration ||
    parent.kind === SyntaxKind.ReturnStatement ||
    (parent.kind === SyntaxKind.ExpressionStatement &&
      node.kind === SyntaxKind.PropertyAccessExpression) ||
    (parent.kind === SyntaxKind.ModuleDeclaration &&
      getNode(parent.body)?.kind === SyntaxKind.ModuleDeclaration) ||
    getAssignment(node) !== undefined
  ) {
    return parent;
  }
  const outer = getParent(parent);
  if (outer === undefined) return undefined;
  if (getSingleVariable(outer) === node || getAssignment(parent) !== undefined) return outer;
  const outermost = getParent(outer);
  return outermost !== undefined &&
    (getSingleVariable(outermost) !== undefined ||
      getSingleInitializer(outermost) === node ||
      isDefaultedAssignment(outermost))
    ? outermost
    : undefined;
};

const isOwnTag = (host: SyntaxNode, tag: SyntaxNode) => {
  const commented = getParent(getParent(tag));
  return (
    (tag.kind !== SyntaxKind.JSDocTypeTag && tag.kind !== SyntaxKind.JSDocSatisfiesTag) ||
    commented?.kind !== SyntaxKind.ParenthesizedExpression ||
    commented === host
  );
};

const getOwnTags = (host: SyntaxNode, comments: readonly SyntaxNode[] | undefined) =>
  (comments ?? []).flatMap((comment, index) => {
    const tags = getNodes(comment.tags);
    if (index + 1 < (comments?.length ?? 0)) {
      return tags.filter((tag) => tag.kind === SyntaxKind.JSDocOverloadTag);
    }
    return tags.every((tag) => isOwnTag(host, tag))
      ? [comment]
      : tags.filter((tag) => isOwnTag(host, tag));
  });

const getParameterTags = (parameter: SyntaxNode) => {
  const signature = getParent(parameter);
  const name = getNode(parameter.name);
  if (signature === undefined || name === undefined) return [];
  const tags = getJSDocTags(signature).filter((tag) => tag.kind === SyntaxKind.JSDocParameterTag);
  if (name.kind !== SyntaxKind.Identifier) {
    const index = getNodes(signature.parameters).indexOf(parameter);
    return tags.slice(index, index + 1);
  }
  return tags.filter((tag) => {
    const tagName = getNode(tag.name);
    return tagName?.kind === SyntaxKind.Identifier && tagName.text === name.text;
  });
};

const getTypeParameterTags = (parameter: SyntaxNode) => {
  const signature = getParent(parameter);
  const name = getNode(parameter.name)?.text;
  return signature === undefined
    ? []
    : getJSDocTags(signature).filter(
        (tag) =>
          tag.kind === SyntaxKind.JSDocTemplateTag &&
          getNodes(tag.typeParameters).some((inner) => getNode(inner.name)?.text === name),
      );
};

// HACK: the lookup of tsrs climbs from a node to fewer of the nodes that hold its comment than TypeScript 6 does.
export const getJSDocCommentsAndTags = (host: SyntaxNode | SourceFile): SyntaxNode[] => {
  if (host instanceof SourceFile) return [];
  const found = isVariableLike(host) ? getOwnTags(host, getNode(host.initializer)?.jsDoc) : [];
  for (let node: SyntaxNode | undefined = host; node?.parent !== undefined;) {
    found.push(...getOwnTags(host, node.jsDoc));
    if (node.kind === SyntaxKind.Parameter) return [...found, ...getParameterTags(node)];
    if (node.kind === SyntaxKind.TypeParameter) return [...found, ...getTypeParameterTags(node)];
    node = getNextCommentLocation(node);
  }
  return found;
};

export const getJSDocTags = (node: SyntaxNode | SourceFile): SyntaxNode[] =>
  DOCUMENTED_KINDS.has(node.kind)
    ? getJSDocCommentsAndTags(node).flatMap((comment) =>
        comment.kind === SyntaxKind.JSDoc ? getNodes(comment.tags) : [comment],
      )
    : [];

const getTagType = (tag: SyntaxNode | undefined) => getNode(getNode(tag?.typeExpression)?.type);

const getTypeTag = (node: SyntaxNode) =>
  getJSDocTags(node).find((tag) => tag.kind === SyntaxKind.JSDocTypeTag);

export const getJSDocType = (node: SyntaxNode) =>
  getTagType(
    getTypeTag(node) ??
      (node.kind === SyntaxKind.Parameter
        ? getParameterTags(node).find((tag) => tag.typeExpression !== undefined)
        : undefined),
  );

export const getJSDocReturnType = (node: SyntaxNode) => {
  const returned = getTagType(
    getJSDocTags(node).find((tag) => tag.kind === SyntaxKind.JSDocReturnTag),
  );
  if (returned !== undefined) return returned;
  const type = getTagType(getTypeTag(node));
  return type?.kind === SyntaxKind.TypeLiteral
    ? getNode(
        getNodes(type.members).find((member) => member.kind === SyntaxKind.CallSignature)?.type,
      )
    : type?.kind === SyntaxKind.FunctionType
      ? getNode(type.type)
      : undefined;
};

export const getCombinedModifierFlags = (node: SyntaxNode) => {
  const flags = getWrittenModifierFlags(Object(node));
  return (node.flags & NodeFlags.JavaScriptFile) === 0 || node.kind === SyntaxKind.Parameter
    ? flags
    : getJSDocTags(node).reduce(
        (found, tag) => found | (JS_DOC_MODIFIERS.get(tag.kind) ?? ModifierFlags.None),
        flags,
      );
};
