import { ScriptTarget, SyntaxKind } from "tsrs/ast";
import { EmitFlags } from "tsrs/sync";
import { createDiagnostic } from "./diagnostics";
import type { SourceFile, SyntaxNode } from "./nodes";
import { createSourceFile } from "./program";
import { getInteropText, getRemoteOptions, type GivenOptions } from "./resolution";
import type { Session } from "./session";
import { factory } from "./synthetic";

// HACK: one file's code doesn't depend on how names resolve, and TypeScript 7 refuses some of these values.
const getEmitOptions = (options: GivenOptions): GivenOptions => ({
  ...options,
  baseUrl: undefined,
  paths: undefined,
  moduleResolution: undefined,
  resolvePackageJsonExports: undefined,
  resolvePackageJsonImports: undefined,
  target:
    options.target !== undefined && options.target < ScriptTarget.ES2015
      ? ScriptTarget.ES2015
      : options.target,
});

type FileTransformer = (file: SourceFile) => SourceFile;

interface TranspileOptions {
  fileName?: string;
  compilerOptions: GivenOptions;
  reportDiagnostics?: boolean;
  transformers?: { after?: readonly ((context: { factory: typeof factory }) => FileTransformer)[] };
}

const isNode = (value: unknown): value is SyntaxNode =>
  typeof value === "object" && value !== null && "kind" in value;

const getModuleNodes = (statement: SyntaxNode): SyntaxNode[] => {
  const clause = [statement.importClause, statement.exportClause].find(isNode);
  if (clause === undefined) return [statement];
  const bindings = isNode(clause.namedBindings) ? clause.namedBindings : clause;
  const elements = Array.isArray(bindings.elements) ? bindings.elements.filter(isNode) : [];
  return [statement, clause, ...(bindings === clause ? [] : [bindings]), ...elements];
};

const getNodeName = (node: SyntaxNode) => (isNode(node.name) ? node.name.text : undefined);

const getSpecifier = (statement: SyntaxNode) =>
  isNode(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined;

export const createEmitter = (session: Session) => {
  const originals = new WeakMap<object, SyntaxNode>();

  const linkOriginals = (source: SourceFile, written: SourceFile) => {
    const remaining = [...source.statements];
    for (const statement of written.statements) {
      const index = remaining.findIndex(
        (candidate) =>
          candidate.kind === statement.kind && getSpecifier(candidate) === getSpecifier(statement),
      );
      if (index === -1) continue;
      const candidates = remaining.splice(index, 1).flatMap(getModuleNodes);
      for (const node of getModuleNodes(statement)) {
        const original = candidates.find(
          (candidate) =>
            candidate.kind === node.kind && getNodeName(candidate) === getNodeName(node),
        );
        if (original !== undefined) originals.set(node, original);
      }
    }
  };

  const isStrict = (fileName: string, text: string) => {
    const file = createSourceFile(session, fileName, text, ScriptTarget.ESNext);
    const first = file.statements[0];
    return (
      file.externalModuleIndicator !== undefined ||
      (first?.kind === SyntaxKind.ExpressionStatement &&
        isNode(first.expression) &&
        first.expression.kind === SyntaxKind.StringLiteral &&
        first.expression.text === "use strict")
    );
  };

  const transpileModule = (text: string, given: TranspileOptions) => {
    const fileName = given.fileName ?? (given.compilerOptions.jsx ? "module.tsx" : "module.ts");
    const output = session.ask("transpileModule", {
      input: text,
      options: {
        compilerOptions: getRemoteOptions(getEmitOptions(given.compilerOptions)),
        fileName,
        reportDiagnostics: given.reportDiagnostics,
      },
    });
    const written = getInteropText(output.outputText, given.compilerOptions);
    const outputText =
      given.compilerOptions.alwaysStrict === false && !isStrict(fileName, text)
        ? written.replace(/^"use strict";\r?\n/, "")
        : written;
    const transformers = given.transformers?.after ?? [];
    if (transformers.length > 0) {
      const source = createSourceFile(session, fileName, text, ScriptTarget.ESNext);
      const writtenFile = createSourceFile(
        session,
        fileName.replace(/tsx?$/, "js"),
        outputText,
        ScriptTarget.ESNext,
      );
      linkOriginals(source, writtenFile);
      for (const createTransformer of transformers) createTransformer({ factory })(writtenFile);
    }
    return {
      outputText,
      sourceMapText: output.sourceMapText,
      diagnostics: (output.diagnostics ?? []).map((data) =>
        createDiagnostic(data, () =>
          createSourceFile(session, fileName, text, ScriptTarget.ESNext),
        ),
      ),
    };
  };

  // HACK: TypeScript 6 prints on one line a type that the checker wrote as nodes.
  const printNode = (_hint: number, node: SyntaxNode) => {
    const encoded = node.file.tree.encodeNode(node);
    return session.ask("printNode", {
      data: Buffer.from(encoded.bytes).toString("base64"),
      emitNodes: Object.fromEntries(
        encoded.kinds.flatMap((kind, index) =>
          node.file.fileName === "" &&
          (kind === SyntaxKind.TypeLiteral ||
            kind === SyntaxKind.MappedType ||
            kind === SyntaxKind.TupleType)
            ? [[index, { emitFlags: EmitFlags.SingleLine }]]
            : [],
        ),
      ),
    });
  };

  return {
    transpileModule,
    createPrinter: () => ({ printNode }),
    getOriginalNode: (node: SyntaxNode) => originals.get(node) ?? node,
  };
};
