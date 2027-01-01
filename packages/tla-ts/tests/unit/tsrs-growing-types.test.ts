import ts from "@typescript/typescript6";
import { expect, it } from "vite-plus/test";
import { typescript6 } from "./typescript-6";

const PATH = "/model/types.ts";
const LEVELS = 5;

const readLevels = (compiler: typeof ts, source: string) => {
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
  const isReference = (type: ts.Type): type is ts.DeferredTypeReference =>
    "objectFlags" in type &&
    (Number(type.objectFlags) & compiler.ObjectFlags.Reference) !== 0 &&
    "target" in type;
  const lines: string[] = [];
  const visit = (type: ts.Type, level: number) => {
    if (level === LEVELS) return;
    if (type.isUnionOrIntersection()) {
      for (const member of type.types) visit(member, level);
      return;
    }
    if (!isReference(type)) return;
    lines.push(`${level} ${type.node?.getText() ?? "none"}`);
    for (const argument of checker.getTypeArguments(type)) visit(argument, level + 1);
  };
  const file = program.getSourceFile(PATH);
  const declaration = file?.statements.findLast(compiler.isVariableStatement);
  const name = declaration?.declarationList.declarations[0].name;
  if (name === undefined) throw new Error("The model declares no variable");
  visit(checker.getTypeAtLocation(name), 0);
  return lines.sort();
};

const LIBRARY = `interface Array<T> { length: number; pop(): T }
interface ReadonlyArray<T> { length: number; at(index: number): T }
interface Boolean {}
interface CallableFunction {}
interface Function {}
interface IArguments {}
interface NewableFunction {}
interface Number {}
interface Object {}
interface RegExp {}
interface String {}
`;

it.each([
  ["an array", "type Rows<T> = Rows<T[]>[];"],
  ["a readonly array", "type Rows<T> = readonly Rows<T[]>[];"],
  ["an array in parentheses", "type Rows<T> = (Rows<T[]>[]);"],
  ["a tuple", "type Rows<T> = [T, Rows<T[]>];"],
  ["a union with a tuple", "type Rows<T> = null | readonly [Rows<T[]>, Rows<() => T>];"],
  ["a union inside an array", "type Rows<T> = readonly (T | readonly Rows<T[]>[])[];"],
  ["a conditional type", "type Rows<T> = T extends string ? never : T | readonly Rows<T[]>[];"],
  ["a conditional type without a union", "type Rows<T> = T extends string ? T : [Rows<T[]>];"],
  ["an interface", "type Rows<T> = ReadonlyArray<Rows<T[]>>;"],
  [
    "an interface with a default type argument",
    "interface Pair<A, B = 1> { left: A; right: B }\ntype Rows<T> = Pair<Rows<T[]>> | null;",
  ],
  [
    "two aliases that hold each other",
    "type Rows<T> = readonly Right<T[]>[];\ntype Right<T> = readonly Rows<T>[];",
  ],
  ["an alias of another alias", "type List<T> = readonly T[];\ntype Rows<T> = List<Rows<T[]>>;"],
  ["an alias that ends", "type List<T> = readonly T[];\ntype Rows<T> = List<List<List<T>>>;"],
  ["a type written without an alias", "type Rows<T> = { readonly value: T[] };"],
])("reads the node that each level of %s was written as", (_name, types) => {
  const source = `${LIBRARY}${types}\ndeclare const rows: Rows<number>;\n`;
  expect(readLevels(ts, source)).toEqual(readLevels(typescript6, source));
});
