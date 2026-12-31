import ts from "@typescript/typescript6";
import { LIBRARY_MARK } from "./patch-typescript";

const ROOT_NAMES = [
  "Object",
  "Function",
  "CallableFunction",
  "NewableFunction",
  "IArguments",
  "Boolean",
  "Number",
  "BigInt",
  "String",
  "Symbol",
  "Math",
  "JSON",
  "RegExp",
  "Array",
  "Map",
  "ReadonlyMap",
  "Set",
  "ReadonlySet",
  "Promise",
  "Error",
  "Iterator",
  "IterableIterator",
  "IteratorResult",
  "TemplateStringsArray",
  "ThisType",
  "NaN",
  "Infinity",
  "isNaN",
  "isFinite",
  "parseInt",
  "parseFloat",
  "PropertyKey",
  "Partial",
  "Required",
  "Readonly",
  "Pick",
  "Record",
  "Omit",
  "Exclude",
  "Extract",
  "NonNullable",
  "NoInfer",
  "Awaited",
  "Parameters",
  "ReturnType",
  "ConstructorParameters",
  "InstanceType",
  "Uppercase",
  "Lowercase",
  "Capitalize",
  "Uncapitalize",
];

const EXCLUDED_NAMES = new Set([
  "Intl",
  "Temporal",
  "Date",
  "AsyncIterable",
  "AsyncIterator",
  "IteratorConstructor",
]);

const HOST_TEXT = `interface Console {
    log(...data: any[]): void;
    error(...data: any[]): void;
    warn(...data: any[]): void;
}
declare var console: Console;
`;

interface LibraryStatement {
  file: ts.SourceFile;
  names: string[];
  statement: ts.Statement;
}

const getFirstName = (name: ts.Node): string | undefined => {
  let current = name;
  for (;;) {
    if (ts.isIdentifier(current)) return current.text;
    if (ts.isQualifiedName(current)) {
      current = current.left;
      continue;
    }
    if (!ts.isPropertyAccessExpression(current)) return undefined;
    current = current.expression;
  }
};

const getReferences = (node: ts.Node): string[] => {
  const name = ts.isTypeReferenceNode(node)
    ? node.typeName
    : ts.isExpressionWithTypeArguments(node)
      ? node.expression
      : ts.isTypeQueryNode(node)
        ? node.exprName
        : undefined;
  const found = name === undefined ? undefined : getFirstName(name);
  const references = found === undefined ? [] : [found];
  ts.forEachChild(node, (child) => {
    references.push(...getReferences(child));
  });
  return references;
};

const getStatementNames = (statement: ts.Statement) =>
  ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.map((declaration) =>
        declaration.name.getText(statement.getSourceFile()),
      )
    : ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isFunctionDeclaration(statement) ||
        ts.isModuleDeclaration(statement)
      ? [statement.name?.text ?? ""]
      : [];

const getLibraryStatements = (): LibraryStatement[] => {
  const options: ts.CompilerOptions = { lib: ["lib.esnext.d.ts"], types: [] };
  const host = ts.createCompilerHost(options, true);
  const root = "/entry.ts";
  const program = ts.createProgram({
    rootNames: [root],
    options,
    host: {
      ...host,
      getSourceFile: (fileName, languageVersion) =>
        fileName === root
          ? ts.createSourceFile(root, "", languageVersion, false)
          : host.getSourceFile(fileName, languageVersion),
    },
  });
  return program
    .getSourceFiles()
    .flatMap((file) =>
      (ts.isExternalModule(file)
        ? file.statements.flatMap((statement) =>
            ts.isModuleDeclaration(statement) &&
            statement.body !== undefined &&
            ts.isModuleBlock(statement.body)
              ? [...statement.body.statements]
              : [],
          )
        : [...file.statements]
      ).map((statement) => ({ file, names: getStatementNames(statement), statement })),
    );
};

export const createCorePrelude = () => {
  const omittedMembers = new Set<string>();
  const statements = getLibraryStatements().map((entry): LibraryStatement => {
    const statement = entry.statement;
    const isExcluded = (node: ts.Node) =>
      getReferences(node).some((name) => EXCLUDED_NAMES.has(name));
    if (ts.isVariableStatement(statement) && isExcluded(statement)) return { ...entry, names: [] };
    if (!ts.isInterfaceDeclaration(statement)) return entry;
    const members = statement.members.filter((member) => {
      const isKept = !isExcluded(member);
      if (!isKept) omittedMembers.add(`${statement.name.text}.${member.name?.getText(entry.file)}`);
      return isKept;
    });
    return {
      ...entry,
      statement: ts.factory.updateInterfaceDeclaration(
        statement,
        statement.modifiers,
        statement.name,
        statement.typeParameters,
        statement.heritageClauses,
        members,
      ),
    };
  });
  const names = new Set(ROOT_NAMES);
  for (const name of names) {
    for (const entry of statements) {
      if (!entry.names.includes(name)) continue;
      for (const reference of getReferences(entry.statement)) {
        if (!EXCLUDED_NAMES.has(reference)) names.add(reference);
      }
    }
  }
  const printer = ts.createPrinter({ removeComments: true });
  const text = statements
    .filter((entry) => entry.names.some((name) => names.has(name)))
    .map((entry) => printer.printNode(ts.EmitHint.Unspecified, entry.statement, entry.file))
    .join("\n");
  return {
    text: `${LIBRARY_MARK}\n${text}\n${HOST_TEXT}`,
    omittedMembers: [
      ...new Set(
        [...omittedMembers]
          .filter((member) => names.has(member.slice(0, member.indexOf("."))))
          .map((member) => member.slice(member.indexOf(".") + 1)),
      ),
    ],
  };
};
