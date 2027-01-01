import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { type FileHost, Session } from "../../src/tsrs/session";
import { createProgram } from "../../src/typescript/program";
import { getProgramSystem } from "../../src/typescript/system";
import { typescript6 } from "./typescript-6";

const PATH = "/model/types.ts";

const getAliases = (compiler: typeof ts, source: string) => {
  const program = compiler.createProgram({
    rootNames: [PATH],
    options: { noLib: true, strict: true, types: [], target: compiler.ScriptTarget.ESNext },
    host: {
      ...compiler.createCompilerHost({}),
      getSourceFile: (path, options) =>
        path === PATH ? compiler.createSourceFile(path, source, options) : undefined,
      fileExists: (path) => path === PATH,
      readFile: () => undefined,
    },
  });
  const checker = program.getTypeChecker();
  const aliases = (program.getSourceFile(PATH)?.statements ?? []).flatMap((statement) =>
    compiler.isTypeAliasDeclaration(statement)
      ? [[statement.name.text, checker.getTypeAtLocation(statement.name)] as const]
      : [],
  );
  return { checker, types: new Map(aliases) };
};

const COMPILERS = [
  ["TypeScript 6", typescript6],
  ["tsrs", ts],
] as const;

describe.each(COMPILERS)("the types that %s gives", (_name, compiler) => {
  it("name the property that a unique symbol keys", () => {
    const aliases = getAliases(
      compiler,
      `declare const left: unique symbol;
declare const right: unique symbol;
type Left = typeof left;
type Right = typeof right;
type Keyed = { [left]: 1; [right]: 2; plain: 3 };
`,
    );
    const names = ["Left", "Right"].map((name) => {
      const type = aliases.types.get(name);
      return type !== undefined && "escapedName" in type ? type.escapedName : undefined;
    });
    expect(names.every((name) => typeof name === "string" && name.startsWith("__@"))).toBe(true);
    expect(new Set(names).size).toBe(2);
    const keyed = aliases.types
      .get("Keyed")
      ?.getProperties()
      .map((property) => property.escapedName);
    expect(new Set(keyed)).toEqual(new Set([...names, "plain"]));
  });

  it("tell the type whose modifiers a mapped type over a type parameter keeps", () => {
    const aliases = getAliases(
      compiler,
      `type Kept<T> = { [Key in keyof T]: T[Key] };
type Loose<T> = { [Key in keyof T]?: T[Key] };
type Picked<T, K extends keyof T> = { [Key in K]: T[Key] };
type Getters<T> = { [Key in keyof T]: () => T[Key] };
type Flags<T, K extends keyof T> = { [Key in K]: boolean };
type Shape = { readonly held?: 1; open: 2 };
type KeptShape = Kept<Shape>;
type PickedShape = Picked<Shape, "held">;
type Nested<T> = Loose<Kept<T>>;
type Passed<T> = Getters<T>;
type PassedKeys<T, K extends keyof T> = Flags<T, K>;
`,
    );
    const getModifiersType = (name: string) => {
      const type = aliases.types.get(name);
      if (type === undefined) throw new Error(`expected the type ${name}`);
      type.getProperties();
      const modifiers = "modifiersType" in type ? type.modifiersType : undefined;
      return modifiers === undefined ? undefined : aliases.checker.typeToString(Object(modifiers));
    };
    const names = ["Kept", "Picked", "KeptShape", "PickedShape", "Nested", "Passed", "PassedKeys"];
    expect(names.map(getModifiersType)).toEqual(["T", "T", "Shape", "Shape", "Kept<T>", "T", "T"]);
  });

  it("list a union's members in the order that the program names them", () => {
    const aliases = getAliases(
      compiler,
      'type Status = "succeed" | "fail" | 2 | 1;\ntype Maybe = "z" | undefined | "a" | null;\n',
    );
    const getMembers = (name: string) => {
      const type = aliases.types.get(name);
      return type?.isUnion()
        ? type.types.map((member) => aliases.checker.typeToString(member))
        : [];
    };
    expect(getMembers("Status")).toEqual(['"succeed"', '"fail"', "2", "1"]);
    expect(getMembers("Maybe")).toEqual(["undefined", "null", '"z"', '"a"']);
  });

  it("list the elements of an empty tuple", () => {
    const aliases = getAliases(compiler, "type Empty = [];\ntype Pair = [1, 2?];\n");
    const getFlags = (name: string) => {
      const type = aliases.types.get(name);
      const target = type !== undefined && "target" in type ? Object(type.target) : undefined;
      return [target?.elementFlags, target?.fixedLength, target?.minLength];
    };
    const flags = compiler.ElementFlags;
    expect(getFlags("Empty")).toEqual([[], 0, 0]);
    expect(getFlags("Pair")).toEqual([[flags.Required, flags.Optional], 2, 1]);
  });

  it.each([
    "[first?: readonly [string, number] | undefined, ...rest: [1, [2]][]]",
    "{ row: [left: 1, right: { depth: 2; }]; }",
  ])("print %s on one line", (text) => {
    const aliases = getAliases(compiler, `type Printed = ${text};\n`);
    const type = aliases.types.get("Printed");
    if (type === undefined) throw new Error("expected the type Printed");
    const node = aliases.checker.typeToTypeNode(
      type,
      undefined,
      compiler.NodeBuilderFlags.InTypeAlias | compiler.NodeBuilderFlags.NoTruncation,
    );
    if (node === undefined) throw new Error("expected a node for the type Printed");
    const file = compiler.createSourceFile(PATH, "", compiler.ScriptTarget.ESNext);
    expect(compiler.createPrinter().printNode(compiler.EmitHint.Unspecified, node, file)).toBe(
      text,
    );
  });
});

it.each(COMPILERS)(
  "finds the imports of a relative name under the host's folder in %s",
  (_name, compiler) => {
    const files = new Map([
      ["model.ts", 'import { limits } from "./lib.ts";\nexport const copy = limits;\n'],
      ["/virtual/lib.ts", "export const limits = { max: 1 };\n"],
    ]);
    const program = compiler.createProgram({
      rootNames: ["model.ts"],
      options: {
        noLib: true,
        types: [],
        noEmit: true,
        allowImportingTsExtensions: true,
        module: compiler.ModuleKind.ESNext,
        moduleResolution: compiler.ModuleResolutionKind.Bundler,
      },
      host: {
        ...compiler.createCompilerHost({}),
        getCurrentDirectory: () => "/virtual",
        getSourceFile: (path, options) => {
          const text = files.get(path);
          return text === undefined ? undefined : compiler.createSourceFile(path, text, options);
        },
        directoryExists: () => true,
        fileExists: (path) => files.has(path),
        readFile: (path) => files.get(path),
      },
    });
    const [, statement] = program.getSourceFile("model.ts")?.statements ?? [];
    if (!compiler.isVariableStatement(statement)) throw new Error("The model declares no variable");
    const checker = program.getTypeChecker();
    const type = checker.getTypeAtLocation(statement.declarationList.declarations[0].name);
    expect(checker.typeToString(type)).toBe("{ max: number; }");
  },
);

it.each(COMPILERS)("finds no module for an empty name in %s", (_name, compiler) => {
  const host = compiler.createCompilerHost({});
  const found = compiler.resolveModuleName("", PATH, {}, host);
  expect(found.resolvedModule).toBeUndefined();
});

it("resolves every import of a package again for a second in-memory model", () => {
  const files = new Map([
    ["/node_modules/shop/package.json", '{ "name": "shop", "types": "./index.d.ts" }'],
    ["/node_modules/shop/index.d.ts", 'export * from "./price";\nexport * from "./stock";\n'],
    ["/node_modules/shop/price.d.ts", "export declare const price: 3;\n"],
    ["/node_modules/shop/stock.d.ts", "export declare const stock: 7;\n"],
  ]);
  const types = ["first", "second"].map((name) => {
    const source = `import { price, stock } from "shop";\nexport const ${name} = [price, stock] as const;\n`;
    const system = getProgramSystem({ files, source }, "/model.ts");
    const program = createProgram(source, "/model.ts", undefined, system);
    const statement = program.sourceFile.statements[1];
    if (!ts.isVariableStatement(statement)) throw new Error("The model declares no variable");
    const variable = statement.declarationList.declarations[0];
    return program.checker.typeToString(program.checker.getTypeAtLocation(variable.name));
  });
  expect(types).toEqual(["readonly [3, 7]", "readonly [3, 7]"]);
});

it("finds a package's own imports after a relative import read its package.json", () => {
  const files = new Map([
    [
      "/lib/package.json",
      '{ "name": "lib", "types": "./index.d.ts", "imports": { "#stock": "./stock.d.ts" } }',
    ],
    ["/lib/index.d.ts", 'export * from "#stock";\n'],
    ["/lib/stock.d.ts", "export declare const stock: 7;\n"],
  ]);
  const source = 'import { stock } from "./lib";\nexport const count = stock;\n';
  const system = getProgramSystem({ files, source }, "/model.ts");
  const program = createProgram(source, "/model.ts", undefined, system);
  const statement = program.sourceFile.statements[1];
  if (!ts.isVariableStatement(statement)) throw new Error("The model declares no variable");
  const variable = statement.declarationList.declarations[0];
  expect(program.checker.typeToString(program.checker.getTypeAtLocation(variable.name))).toBe("7");
});

it("checks a package whose JavaScript and declarations name different files alike", () => {
  const files = new Map([
    [
      "/node_modules/typed/package.json",
      '{ "name": "typed", "type": "module", "main": "./index.js", "types": "./index.d.ts" }',
    ],
    ["/node_modules/typed/index.js", 'export { part } from "./part.js";\n'],
    ["/node_modules/typed/index.d.ts", 'export { part } from "./part.js";\n'],
    ["/node_modules/typed/part.js", "export const part = (value) => [value];\n"],
    ["/node_modules/typed/part.d.ts", "export declare const part: (value: 3) => 7;\n"],
    [
      "/node_modules/plain/package.json",
      '{ "name": "plain", "type": "module", "main": "./index.js" }',
    ],
    [
      "/node_modules/plain/index.js",
      'import { part } from "typed";\nexport const own = part(3);\n',
    ],
  ]);
  const source =
    'import { part } from "typed";\nimport { own } from "plain";\nexport const both = [part(3), own] as const;\n';
  const system = getProgramSystem({ files, source }, "/model.ts");
  const program = createProgram(source, "/model.ts", undefined, system);
  const statement = program.sourceFile.statements[2];
  if (!ts.isVariableStatement(statement)) throw new Error("The model declares no variable");
  const variable = statement.declarationList.declarations[0];
  const type = program.checker.getTypeAtLocation(variable.name);
  expect(program.checker.typeToString(type)).toBe("readonly [7, any[]]");
});

it("answers for each program that is still loading, and not only for the last one", () => {
  const found: unknown[] = [];
  const session = new Session((answers) => ({
    requestText: () => {
      for (const path of ["/first.js", "/second.js", "/model.ts", "/missing.js"]) {
        found.push(answers.answerFile("fileExists", path));
      }
      return "";
    },
    requestBytes: () => new Uint8Array(),
  }));
  const getHost = (path: string): FileHost => ({
    rootPaths: new Map([[path, path]]),
    readFile: () => undefined,
    fileExists: (name) => name === path,
    directoryExists: undefined,
    realpath: undefined,
    getAccessibleEntries: undefined,
    resolveModule: undefined,
  });
  session.runWithHost(getHost("/model.ts"), () =>
    session.runWithHost(getHost("/first.js"), () =>
      session.runWithHost(getHost("/second.js"), () => session.ask("initialize", null)),
    ),
  );
  expect(found).toEqual([true, true, true, false]);
});
