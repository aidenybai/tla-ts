import ts from "@typescript/typescript6";
import { type CodeNode, numeral, type Operand, recordOf, setOf, string, tuple } from "./code-store";
import { isTypeReference } from "../context";
import { isTupleTarget } from "./frame";
import { isTlaString } from "./units";

interface DeclaredProperty {
  key: string;
  path: string;
  type: number;
  isOptional: boolean;
}

type TypeDescriptor =
  | { kind: "any"; text: string }
  | {
      kind: "primitive";
      text: string;
      types: readonly string[];
      strings: readonly string[];
      numbers: readonly number[];
      booleans: readonly boolean[];
    }
  | { kind: "union" | "all"; text: string; members: readonly number[] }
  | {
      kind: "object";
      text: string;
      isCallable: boolean;
      isObjectOnly: boolean;
      properties: readonly DeclaredProperty[];
    }
  | { kind: "array"; text: string; elements: readonly number[]; rest: number; required: number };

type PrimitiveDescriptor = Extract<TypeDescriptor, { kind: "primitive" }>;

export interface DeclaredBoundary {
  type: number;
  text: string;
}

export interface DeclaredFunction {
  name: string;
  parameters: ReadonlyMap<string, DeclaredBoundary>;
  returned: DeclaredBoundary | undefined;
}

export interface DeclaredTypes {
  getFunction: (
    path: string,
    body: ts.Node,
    parameters: readonly ts.ParameterDeclaration[],
  ) => DeclaredFunction | undefined;
  getBinding: (path: string, name: ts.Identifier) => DeclaredBoundary | undefined;
  getLocation: (path: string, position: number) => string;
  getTable: (
    getNumber: (value: number) => CodeNode,
    getStr: (text: string) => CodeNode,
  ) => CodeNode;
}

const UNCHECKED_FLAGS =
  ts.TypeFlags.Any |
  ts.TypeFlags.Unknown |
  ts.TypeFlags.Never |
  ts.TypeFlags.Void |
  ts.TypeFlags.TypeParameter |
  ts.TypeFlags.Index |
  ts.TypeFlags.IndexedAccess |
  ts.TypeFlags.Conditional |
  ts.TypeFlags.Substitution;

const PRIMITIVE_FLAGS =
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.ESSymbolLike |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Null;

const MOST_DEPTH = 8;

const PENDING: TypeDescriptor = { kind: "any", text: "" };

const NUMERIC_ENUM = {
  kind: "primitive",
  types: ["number"],
  strings: [],
  numbers: [],
  booleans: [],
} as const;

const getPrimitiveTypes = (type: ts.Type) =>
  [
    { flags: ts.TypeFlags.StringLike & ~ts.TypeFlags.StringLiteral, name: "string" },
    { flags: ts.TypeFlags.NumberLike & ~ts.TypeFlags.NumberLiteral, name: "number" },
    { flags: ts.TypeFlags.BigIntLike, name: "bigint" },
    { flags: ts.TypeFlags.Boolean, name: "boolean" },
    { flags: ts.TypeFlags.ESSymbolLike, name: "symbol" },
    { flags: ts.TypeFlags.Undefined, name: "undefined" },
    { flags: ts.TypeFlags.Null, name: "null" },
  ].flatMap((primitive) => (type.flags & primitive.flags ? [primitive.name] : []));

const isFunctionWithBody = (
  node: ts.Node,
): node is ts.FunctionLikeDeclaration & { body: ts.ConciseBody } =>
  ts.isFunctionLike(node) && "body" in node && node.body !== undefined;

const getParameterNames = (parameters: readonly ts.ParameterDeclaration[]) =>
  parameters.flatMap((parameter) =>
    ts.isIdentifier(parameter.name) && parameter.name.text === "this"
      ? []
      : [ts.isIdentifier(parameter.name) ? parameter.name.text : ""],
  );

const getFunctionName = (node: ts.FunctionLikeDeclaration) => {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  const name =
    node.name ??
    (ts.isVariableDeclaration(node.parent) || ts.isPropertyAssignment(node.parent)
      ? node.parent.name
      : undefined);
  return name !== undefined && (ts.isIdentifier(name) || ts.isPrivateIdentifier(name))
    ? name.text
    : "an anonymous function";
};

const getUnparenthesized = (expression: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(expression) ? getUnparenthesized(expression.expression) : expression;

const getAsserted = (expression: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(expression) ||
  ts.isAsExpression(expression) ||
  ts.isTypeAssertionExpression(expression) ||
  ts.isNonNullExpression(expression) ||
  ts.isSatisfiesExpression(expression)
    ? getAsserted(expression.expression)
    : expression;

const isUnclaimed = (checker: ts.TypeChecker, initializer: ts.Expression | undefined) => {
  if (initializer === undefined) return false;
  const inner = getAsserted(initializer);
  return (
    (checker.getTypeAtLocation(inner).flags & ts.TypeFlags.Any) !== 0 ||
    (inner !== getUnparenthesized(initializer) &&
      (ts.isObjectLiteralExpression(inner) || ts.isArrayLiteralExpression(inner)))
  );
};

const getPropertyPath = (name: string) =>
  /^[A-Za-z_$][\w$]*$/.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;

const isFromDeclarationFile = (type: ts.Type) => {
  const declarations = (type.aliasSymbol ?? type.getSymbol())?.declarations ?? [];
  return (
    declarations.length > 0 &&
    declarations.every((declaration) => declaration.getSourceFile().isDeclarationFile)
  );
};

interface DeclaredNodes {
  functions: Map<number, ts.FunctionLikeDeclaration>;
  bindings: Map<number, ts.VariableDeclaration>;
}

export interface SourceEdit {
  start: number;
  end: number;
  text: string;
}

export interface EditedEntry {
  path: string;
  edits: readonly SourceEdit[];
}

export interface TypedProgram {
  getSourceFile: (path: string) => ts.SourceFile | undefined;
  getSourceFiles: () => readonly ts.SourceFile[];
  checker: ts.TypeChecker;
}

const getReadNames = (sourceFiles: readonly ts.SourceFile[]) => {
  const reads = new Map<string, ts.Node[]>();
  const addRead = (name: string, node: ts.Node) => {
    const known = reads.get(name);
    if (known === undefined) reads.set(name, [node]);
    else known.push(node);
  };
  const collect = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node)) addRead(node.name.text, node.name);
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      addRead(node.argumentExpression.text, node.argumentExpression);
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const key = node.propertyName ?? node.name;
      if (ts.isIdentifier(key) || ts.isStringLiteral(key)) addRead(key.text, node);
    }
    ts.forEachChild(node, collect);
  };
  for (const sourceFile of sourceFiles) {
    if (!sourceFile.isDeclarationFile) collect(sourceFile);
  }
  return reads;
};

export const createDeclaredTypes = (program: TypedProgram, entry: EditedEntry): DeclaredTypes => {
  const checker = program.checker;
  const getSourceFile = program.getSourceFile;
  const edits = entry.edits.toSorted((left, right) => left.start - right.start);
  const getSourcePosition = (path: string, position: number) => {
    if (path !== entry.path) return position;
    let shift = 0;
    for (const edit of edits) {
      const start = edit.start + shift;
      if (position < start) break;
      if (position < start + edit.text.length) return undefined;
      shift += edit.text.length - (edit.end - edit.start);
    }
    return position - shift;
  };
  let reads: Map<string, ts.Node[]> | undefined;
  const readDeclarations = new Map<string, Set<ts.Declaration>>();
  const getReadSymbol = (node: ts.Node, name: string) =>
    ts.isBindingElement(node)
      ? checker.getPropertyOfType(checker.getTypeAtLocation(node.parent), name)
      : checker.getSymbolAtLocation(node);
  const isRead = (property: ts.Symbol) => {
    reads ??= getReadNames(program.getSourceFiles());
    const nodes = reads.get(property.name) ?? [];
    const declarations = property.declarations ?? [];
    if (declarations.length === 0) return nodes.length > 0;
    let read = readDeclarations.get(property.name);
    if (read === undefined) {
      read = new Set(
        nodes.flatMap((node) => getReadSymbol(node, property.name)?.declarations ?? []),
      );
      readDeclarations.set(property.name, read);
    }
    return declarations.some((declaration) => read.has(declaration));
  };
  const descriptors: TypeDescriptor[] = [];
  const described = new Map<ts.Type, number>();
  const files = new Map<string, DeclaredNodes>();
  const getText = (type: ts.Type) => {
    const text = checker.typeToString(type);
    return isTlaString(text) ? text : "its declared type";
  };
  const reserve = (type: ts.Type) => {
    descriptors.push(PENDING);
    described.set(type, descriptors.length);
    return descriptors.length;
  };
  const fill = (id: number, descriptor: TypeDescriptor) => {
    descriptors[id - 1] = descriptor;
    return descriptor.kind === "any" ? 0 : id;
  };
  const getPrimitive = (type: ts.Type): PrimitiveDescriptor | undefined => {
    if (type.isUnion() && !(type.flags & ts.TypeFlags.Boolean)) return undefined;
    if (!(type.flags & PRIMITIVE_FLAGS)) return undefined;
    if (type.flags & ts.TypeFlags.EnumLiteral && type.isNumberLiteral()) {
      return { ...NUMERIC_ENUM, text: getText(type) };
    }
    return {
      kind: "primitive",
      text: getText(type),
      types: getPrimitiveTypes(type),
      strings: type.isStringLiteral() ? [type.value] : [],
      numbers: type.isNumberLiteral() ? [type.value] : [],
      booleans:
        type.flags & ts.TypeFlags.BooleanLiteral ? [checker.typeToString(type) === "true"] : [],
    };
  };
  const mergePrimitives = (text: string, primitives: readonly PrimitiveDescriptor[]) => ({
    kind: "primitive" as const,
    text,
    types: [...new Set(primitives.flatMap((primitive) => primitive.types))],
    strings: primitives.flatMap((primitive) => primitive.strings),
    numbers: primitives.flatMap((primitive) => primitive.numbers),
    booleans: primitives.flatMap((primitive) => primitive.booleans),
  });
  const getDescriptor = (type: ts.Type, depth: number): number => {
    const known = described.get(type);
    if (known !== undefined) {
      const descriptor = descriptors[known - 1];
      return descriptor !== PENDING && descriptor.kind === "any" ? 0 : known;
    }
    if (type.flags & UNCHECKED_FLAGS || depth > MOST_DEPTH) return 0;
    const primitive = getPrimitive(type);
    if (primitive !== undefined) return fill(reserve(type), primitive);
    const getInner = (inner: ts.Type) => getDescriptor(inner, depth + 1);
    if (type.isUnion()) {
      const id = reserve(type);
      const primitives = type.types.flatMap((member) => getPrimitive(member) ?? []);
      const others = type.types.filter((member) => getPrimitive(member) === undefined);
      const members = others.map(getInner);
      if (members.includes(0)) return fill(id, { kind: "any", text: "" });
      const text = getText(type);
      if (others.length === 0) return fill(id, mergePrimitives(text, primitives));
      descriptors.push(mergePrimitives(text, primitives));
      return fill(id, {
        kind: "union",
        text,
        members: primitives.length === 0 ? members : [...members, descriptors.length],
      });
    }
    if (type.isIntersection()) {
      const id = reserve(type);
      const primitives = type.types.filter((member) => member.flags & PRIMITIVE_FLAGS);
      const members = (primitives.length > 0 ? primitives : type.types)
        .map(getInner)
        .filter((member) => member !== 0);
      return fill(
        id,
        members.length === 0
          ? { kind: "any", text: "" }
          : { kind: "all", text: getText(type), members },
      );
    }
    if (type.flags & ts.TypeFlags.NonPrimitive) {
      return fill(reserve(type), {
        kind: "object",
        text: getText(type),
        isCallable: false,
        isObjectOnly: true,
        properties: [],
      });
    }
    if (!(type.flags & ts.TypeFlags.Object)) return 0;
    const id = reserve(type);
    const text = getText(type);
    if (checker.isArrayType(type) && isTypeReference(type)) {
      const element = checker.getTypeArguments(type)[0];
      return fill(id, {
        kind: "array",
        text,
        elements: [],
        rest: element === undefined ? 0 : getInner(element),
        required: 0,
      });
    }
    if (isTypeReference(type) && isTupleTarget(type.target)) {
      const flags = type.target.elementFlags;
      const required = flags.findIndex((flag) => (flag & ts.ElementFlags.Required) === 0);
      const count = required === -1 ? flags.length : required;
      return fill(id, {
        kind: "array",
        text,
        elements: checker.getTypeArguments(type).slice(0, count).map(getInner),
        rest: 0,
        required: count,
      });
    }
    const isCallable =
      type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0;
    return fill(id, {
      kind: "object",
      text,
      isCallable,
      isObjectOnly: false,
      properties: isFromDeclarationFile(type)
        ? []
        : checker.getPropertiesOfType(type).flatMap((property) => {
            const name = String(property.escapedName);
            if (name.startsWith("__@") || name.startsWith("__#") || !isRead(property)) return [];
            const propertyType = getInner(checker.getTypeOfSymbol(property));
            return propertyType === 0
              ? []
              : [
                  {
                    key: property.name,
                    path: getPropertyPath(property.name),
                    type: propertyType,
                    isOptional: (property.flags & ts.SymbolFlags.Optional) !== 0,
                  },
                ];
          }),
    });
  };
  const getBoundary = (type: ts.Type): DeclaredBoundary | undefined => {
    const id = getDescriptor(type, 0);
    return id === 0 ? undefined : { type: id, text: descriptors[id - 1].text };
  };
  const getNodes = (path: string) => {
    const known = files.get(path);
    if (known !== undefined) return known;
    const nodes: DeclaredNodes = { functions: new Map(), bindings: new Map() };
    const sourceFile = getSourceFile(path);
    const collect = (node: ts.Node): void => {
      if (isFunctionWithBody(node)) nodes.functions.set(node.body.getStart(), node);
      if (ts.isVariableDeclaration(node) && node.type !== undefined && ts.isIdentifier(node.name)) {
        nodes.bindings.set(node.name.getStart(), node);
      }
      ts.forEachChild(node, collect);
    };
    if (sourceFile !== undefined && !sourceFile.isDeclarationFile && /\.[cm]?tsx?$/.test(path)) {
      collect(sourceFile);
    }
    files.set(path, nodes);
    return nodes;
  };
  return {
    getFunction: (path, body, parameters) => {
      const start = getSourcePosition(path, body.getStart());
      const node = start === undefined ? undefined : getNodes(path).functions.get(start);
      const end = getSourcePosition(path, body.getEnd());
      const stripped =
        node?.body === undefined || end === undefined ? -1 : node.body.getEnd() - end;
      if (
        node === undefined ||
        stripped < 0 ||
        body
          .getSourceFile()
          .text.slice(body.getEnd(), body.getEnd() + stripped)
          .trim() !== "" ||
        getParameterNames(node.parameters).join(",") !== getParameterNames(parameters).join(",")
      ) {
        return undefined;
      }
      const signature = checker.getSignatureFromDeclaration(node);
      return {
        name: getFunctionName(node),
        parameters: new Map(
          node.parameters.flatMap((parameter) => {
            if (
              parameter.type === undefined ||
              parameter.dotDotDotToken !== undefined ||
              !ts.isIdentifier(parameter.name)
            ) {
              return [];
            }
            const boundary = getBoundary(checker.getTypeAtLocation(parameter.name));
            return boundary === undefined ? [] : [[parameter.name.text, boundary] as const];
          }),
        ),
        returned:
          node.type === undefined ||
          signature === undefined ||
          ts.isConstructorDeclaration(node) ||
          node.asteriskToken !== undefined ||
          (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Async) !== 0
            ? undefined
            : getBoundary(checker.getReturnTypeOfSignature(signature)),
      };
    },
    getBinding: (path, name) => {
      const start = getSourcePosition(path, name.getStart());
      const declaration = start === undefined ? undefined : getNodes(path).bindings.get(start);
      if (
        declaration === undefined ||
        declaration.name.getText() !== name.text ||
        isUnclaimed(checker, declaration.initializer)
      ) {
        return undefined;
      }
      return getBoundary(checker.getTypeAtLocation(declaration.name));
    },
    getLocation: (path, position) => {
      const start = getSourcePosition(path, position);
      const sourceFile = getSourceFile(path);
      if (start === undefined || sourceFile === undefined) return path;
      const location = sourceFile.getLineAndCharacterOfPosition(start);
      return `${path}:${location.line + 1}:${location.character + 1}`;
    },
    getTable: (getNumber, getStr) =>
      tuple(
        descriptors.map((descriptor) => {
          const fields: [string, Operand][] = [
            ["kind", string(descriptor.kind)],
            ["text", string(descriptor.text)],
          ];
          switch (descriptor.kind) {
            case "any":
              break;
            case "primitive":
              fields.push(
                ["types", setOf(descriptor.types.map(string))],
                [
                  "values",
                  setOf([
                    ...descriptor.strings.map(getStr),
                    ...descriptor.booleans.map((value) => (value ? "True" : "False")),
                  ]),
                ],
                ["numbers", setOf(descriptor.numbers.map(getNumber))],
              );
              break;
            case "union":
            case "all":
              fields.push(["members", setOf(descriptor.members.map(numeral))]);
              break;
            case "object":
              fields.push(
                ["isCallable", descriptor.isCallable ? "TRUE" : "FALSE"],
                ["isObjectOnly", descriptor.isObjectOnly ? "TRUE" : "FALSE"],
                [
                  "properties",
                  tuple(
                    descriptor.properties.map((property) =>
                      recordOf([
                        ["key", getStr(property.key)],
                        ["path", string(isTlaString(property.path) ? property.path : ".?")],
                        ["type", numeral(property.type)],
                        ["isOptional", property.isOptional ? "TRUE" : "FALSE"],
                      ]),
                    ),
                  ),
                ],
              );
              break;
            case "array":
              fields.push(
                ["elements", tuple(descriptor.elements.map(numeral))],
                ["rest", numeral(descriptor.rest)],
                ["required", numeral(descriptor.required)],
              );
              break;
          }
          return recordOf(fields);
        }),
      ),
  };
};
