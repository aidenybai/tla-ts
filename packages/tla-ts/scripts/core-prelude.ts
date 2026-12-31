import ts from "@typescript/typescript6";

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
  "RawJSON",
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
  omitted: readonly ts.Node[];
}

const getFirstName = (name: ts.Node): string | undefined =>
  ts.isIdentifier(name)
    ? name.text
    : ts.isQualifiedName(name)
      ? getFirstName(name.left)
      : ts.isPropertyAccessExpression(name)
        ? getFirstName(name.expression)
        : undefined;

const getReferences = (node: ts.Node, omitted: readonly ts.Node[] = []): string[] => {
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
    if (!omitted.includes(child)) references.push(...getReferences(child));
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
          ? ts.createSourceFile(root, "", languageVersion)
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
      ).map((statement) => ({ file, names: getStatementNames(statement), statement, omitted: [] })),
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
    const omitted = statement.members.filter(isExcluded);
    for (const member of omitted) {
      omittedMembers.add(`${statement.name.text}.${member.name?.getText(entry.file)}`);
    }
    return { ...entry, omitted };
  });
  const names = new Set(ROOT_NAMES);
  for (const name of names) {
    for (const entry of statements) {
      if (!entry.names.includes(name)) continue;
      for (const reference of getReferences(entry.statement, entry.omitted)) {
        if (!EXCLUDED_NAMES.has(reference)) names.add(reference);
      }
    }
  }
  const printer = ts.createPrinter({ removeComments: true });
  const print = (node: ts.Node, file: ts.SourceFile) =>
    printer.printNode(ts.EmitHint.Unspecified, node, file);
  const text = statements
    .filter((entry) => entry.names.some((name) => names.has(name)))
    .map((entry) =>
      entry.omitted.reduce<string>(
        (kept, member) => kept.replace(`${print(member, entry.file).replace(/^/gm, "    ")}\n`, ""),
        print(entry.statement, entry.file),
      ),
    )
    .join("\n");
  return {
    text: `${text}\n${HOST_TEXT}`,
    omittedMembers: [
      ...new Set(
        [...omittedMembers]
          .filter((member) => names.has(member.slice(0, member.indexOf("."))))
          .map((member) => member.slice(member.indexOf(".") + 1)),
      ),
    ],
  };
};
