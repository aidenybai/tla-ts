import { NodeFlags, SyntaxKind } from "tsrs/ast";
import { TlaTypeScriptError } from "../errors";
import { type NodeList, SourceFile, SyntaxNode } from "./nodes";

type Child = SyntaxNode | NodeList | undefined;
type Visitor = (node: SyntaxNode) => SyntaxNode;

interface TextRange {
  pos: number;
  end: number;
}

const createEmptyFile = () =>
  new SourceFile({
    fileName: "",
    text: "",
    impliedNodeFormat: undefined,
    languageVersion: 0,
    readTree: () => {
      throw new TlaTypeScriptError("a file that tla makes has no tree");
    },
    readErrors: () => [],
  });

const createNodeArray = (nodes: readonly SyntaxNode[]): NodeList =>
  Object.assign([...nodes], {
    pos: -1,
    end: -1,
    hasTrailingComma: false,
    parent: createEmptyFile(),
  });

const createNode = (kind: SyntaxKind, children: Readonly<Record<string, Child>>) => {
  const slots = Object.values(children).filter((child) => child !== undefined);
  const first = slots.flat()[0];
  const node = new SyntaxNode(
    kind,
    -1,
    -1,
    NodeFlags.Synthesized,
    undefined,
    first?.file ?? createEmptyFile(),
    0,
  );
  Object.assign(node, children);
  node.slots = slots;
  return node;
};

const copyNode = (
  node: SyntaxNode,
  children: Readonly<Record<string, Child>>,
  replacements: ReadonlyMap<number, SyntaxNode>,
): SyntaxNode => {
  const changed = new Map<unknown, Child>();
  for (const [name, child] of Object.entries(children)) changed.set(node[name], child);
  const slots: (SyntaxNode | NodeList)[] = [];
  for (const slot of node.slots ?? []) slots.push(changed.get(slot) ?? slot);
  return Object.assign(Object.create(node), children, { slots, replacements });
};

export const visitEachChild = (node: SyntaxNode, visit: Visitor) => {
  const children: Record<string, Child> = {};
  const replacements = new Map<number, SyntaxNode>();
  const visitChild = (child: SyntaxNode) => {
    const visited = visit(child);
    if (visited !== child) replacements.set(child.index, visited);
    return visited;
  };
  for (const slot of node.slots ?? []) {
    const name = Object.keys(node).find((innerName) => node[innerName] === slot);
    if (name === undefined) continue;
    const count = replacements.size;
    const visited = Array.isArray(slot)
      ? Object.assign(slot.map(visitChild), { ...slot })
      : visitChild(slot);
    if (replacements.size > count) children[name] = visited;
  }
  return replacements.size === 0 ? node : copyNode(node, children, replacements);
};

export const factory = {
  createNodeArray,
  createToken: (kind: SyntaxKind) => createNode(kind, {}),
  createNamedImports: (elements: readonly SyntaxNode[]) =>
    createNode(SyntaxKind.NamedImports, { elements: createNodeArray(elements) }),
  createNamedExports: (elements: readonly SyntaxNode[]) =>
    createNode(SyntaxKind.NamedExports, { elements: createNodeArray(elements) }),
  createImportClause: (
    phaseModifier: SyntaxKind | undefined,
    name: SyntaxNode | undefined,
    namedBindings: SyntaxNode | undefined,
  ) =>
    Object.assign(createNode(SyntaxKind.ImportClause, { name, namedBindings }), {
      phaseModifier,
      isTypeOnly: phaseModifier === SyntaxKind.TypeKeyword,
    }),
  createImportDeclaration: (
    modifiers: NodeList | undefined,
    importClause: SyntaxNode | undefined,
    moduleSpecifier: SyntaxNode,
    attributes: SyntaxNode | undefined,
  ) =>
    createNode(SyntaxKind.ImportDeclaration, {
      modifiers,
      importClause,
      moduleSpecifier,
      attributes,
    }),
  createExportDeclaration: (
    modifiers: NodeList | undefined,
    isTypeOnly: boolean,
    exportClause: SyntaxNode | undefined,
    moduleSpecifier: SyntaxNode | undefined,
    attributes: SyntaxNode | undefined,
  ) =>
    Object.assign(
      createNode(SyntaxKind.ExportDeclaration, {
        modifiers,
        exportClause,
        moduleSpecifier,
        attributes,
      }),
      { isTypeOnly },
    ),
  createExpressionStatement: (expression: SyntaxNode) =>
    createNode(SyntaxKind.ExpressionStatement, { expression }),
  updateUnionTypeNode: (node: SyntaxNode, types: NodeList) => {
    const written = node.file.tree.getNode(node.index);
    const before = written instanceof SyntaxNode ? written.types : undefined;
    const replacements = new Map<number, SyntaxNode>();
    if (Array.isArray(before)) {
      for (const [position, type] of types.entries()) {
        replacements.set(before[position].index, type);
      }
    }
    return copyNode(node, { types }, replacements);
  },
};

export const transform = (
  node: SyntaxNode,
  transformers: readonly ((context: { factory: typeof factory }) => Visitor)[],
) => ({
  transformed: [
    transformers.reduce(
      (current, createTransformer) => createTransformer({ factory })(current),
      node,
    ),
  ],
});

export const setTextRange = <Range extends SyntaxNode>(node: Range, location: TextRange) => {
  node.pos = location.pos;
  node.end = location.end;
  if (location instanceof SyntaxNode) node.file = location.file;
  return node;
};
