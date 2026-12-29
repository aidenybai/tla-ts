import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { getValueSymbol, isAssignment, isUpdate } from "../../contracts/subject";
import { isObjectType, isTypeReference } from "../context";
import type { Heap } from "./heap";
import type { JsObject, JsValue } from "./values";

export interface OpenedParameter {
  name: string;
  type: ts.Type;
}

/** One way in which code outside the program can run a class. */
export interface ClassMember {
  name: string;
  node: ts.Node;
  isOnInstance: boolean;
  opened: OpenedParameter[];
  run: (args: readonly JsValue[]) => JsValue;
}

interface ClassMembersOptions {
  checker: ts.TypeChecker;
  heap: Heap;
  symbol: ts.Symbol;
  value: JsObject;
  listOpened: (signature: ts.Signature, node: ts.Node) => OpenedParameter[];
}

export const isLibraryNode = (node: ts.Node) =>
  /(?:^|\/)lib\.[\w.]*d\.ts$/.test(node.getSourceFile().fileName);

const isHidden = (declaration: ts.Declaration) => {
  const name = ts.getNameOfDeclaration(declaration);
  return (
    (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Private) !== 0 ||
    (name !== undefined && ts.isPrivateIdentifier(name))
  );
};

const isActing = (node: ts.Node): boolean =>
  ts.isCallExpression(node) ||
  ts.isNewExpression(node) ||
  ts.isTaggedTemplateExpression(node) ||
  ts.isPropertyAccessExpression(node) ||
  isUpdate(node) ||
  isAssignment(node) ||
  ts.forEachChild(node, isActing) === true;

const FUNCTION_TYPES = new Set(["CallableFunction", "Function", "NewableFunction"]);

const isFunctionType = (type: ts.Type) => {
  const owner = type.getSymbol()?.declarations?.[0];
  return (
    type.getCallSignatures().length + type.getConstructSignatures().length > 0 ||
    (owner !== undefined && isLibraryNode(owner) && FUNCTION_TYPES.has(type.symbol.name))
  );
};

const holdsMatch = (
  checker: ts.TypeChecker,
  type: ts.Type,
  node: ts.Node,
  isMatch: (type: ts.Type) => boolean,
  seen: Set<ts.Type>,
): boolean => {
  if (seen.has(type)) return false;
  seen.add(type);
  if (type.isUnionOrIntersection()) {
    return type.types.some((part) => holdsMatch(checker, part, node, isMatch, seen));
  }
  if (type.flags & ts.TypeFlags.NonPrimitive) return true;
  if (type.flags & ts.TypeFlags.TypeParameter) {
    const constraint = checker.getBaseConstraintOfType(type);
    return constraint !== undefined && holdsMatch(checker, constraint, node, isMatch, seen);
  }
  if ((type.flags & ts.TypeFlags.Object) === 0) {
    return (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
  }
  if (isMatch(type)) return true;
  const owner = type.getSymbol()?.declarations?.[0];
  const isMapped = isObjectType(type) && (type.objectFlags & ts.ObjectFlags.Mapped) !== 0;
  if (checker.isArrayLikeType(type) || (owner !== undefined && isLibraryNode(owner) && !isMapped)) {
    return (
      isTypeReference(type) &&
      checker.getTypeArguments(type).some((part) => holdsMatch(checker, part, node, isMatch, seen))
    );
  }
  const properties = type.getProperties();
  const indexes = checker.getIndexInfosOfType(type);
  return (
    properties.length + indexes.length === 0 ||
    indexes.some((index) => holdsMatch(checker, index.type, node, isMatch, seen)) ||
    properties.some((property) =>
      holdsMatch(checker, checker.getTypeOfSymbolAtLocation(property, node), node, isMatch, seen),
    )
  );
};

const isField = (property: ts.Symbol) =>
  (property.flags & (ts.SymbolFlags.Method | ts.SymbolFlags.Accessor)) === 0;

/** Whether an instance of a class holds a function, which its methods could call. */
export const isHoldingFunction = (checker: ts.TypeChecker, symbol: ts.Symbol) => {
  const declaration = symbol.valueDeclaration;
  const type = checker.getDeclaredTypeOfSymbol(symbol);
  return (
    declaration === undefined ||
    type
      .getProperties()
      .some(
        (property) =>
          isField(property) &&
          holdsMatch(
            checker,
            checker.getTypeOfSymbolAtLocation(property, declaration),
            declaration,
            isFunctionType,
            new Set([type]),
          ),
      )
  );
};

/** Whether outside code can give an instance of a class this object, through a field or a parameter. */
export const isTakingObject = (
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
  object: ts.Declaration,
) => {
  const declaration = symbol.valueDeclaration;
  if (declaration === undefined) return true;
  const type = checker.getDeclaredTypeOfSymbol(symbol);
  const objectType = checker.getTypeAtLocation(object);
  const isTaking = (part: ts.Symbol) =>
    holdsMatch(
      checker,
      checker.getTypeOfSymbolAtLocation(part, declaration),
      declaration,
      (held) => checker.isTypeAssignableTo(objectType, held),
      new Set([type]),
    );
  const classType = checker.getTypeOfSymbolAtLocation(symbol, declaration);
  return (
    classType
      .getConstructSignatures()
      .some((signature) => signature.getParameters().some(isTaking)) ||
    [...type.getProperties(), ...classType.getProperties()].some((property) => {
      if (property.name === "prototype") return false;
      const signatures = checker
        .getTypeOfSymbolAtLocation(property, declaration)
        .getCallSignatures();
      return signatures.length === 0
        ? isTaking(property)
        : signatures.some((signature) => signature.getParameters().some(isTaking));
    })
  );
};

const isOpaque = (node: ts.Node): boolean =>
  node.kind === ts.SyntaxKind.SuperKeyword ||
  ts.isAssertionExpression(node) ||
  (node.kind === ts.SyntaxKind.ThisKeyword &&
    !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node)) ||
  ts.forEachChild(node, isOpaque) === true;

const listClassChain = (
  checker: ts.TypeChecker,
  declaration: ts.Declaration | undefined,
): ts.ClassLikeDeclaration[] | undefined => {
  if (declaration === undefined || !ts.isClassLike(declaration)) return undefined;
  const base = declaration.heritageClauses?.find(
    (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
  )?.types[0];
  if (base === undefined) return [declaration];
  if (!ts.isIdentifier(base.expression)) return undefined;
  const bases = listClassChain(checker, getValueSymbol(checker, base.expression)?.valueDeclaration);
  return bases === undefined ? undefined : [declaration, ...bases];
};

/** Whether no instance, field or parameter of a class can hold an object, so its code reaches only the objects that it names. */
export const isHoldingNoObject = (
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
  hasAdditions: (node: ts.ClassLikeDeclaration) => boolean,
) => {
  const chain = listClassChain(checker, symbol.valueDeclaration);
  if (chain === undefined || chain.some((node) => isOpaque(node) || hasAdditions(node))) {
    return false;
  }
  const declaration = chain[0];
  const isHoldingObject = (part: ts.Symbol) =>
    holdsMatch(
      checker,
      checker.getTypeOfSymbolAtLocation(part, declaration),
      declaration,
      () => true,
      new Set(),
    );
  const classType = checker.getTypeOfSymbolAtLocation(symbol, declaration);
  return (
    ![
      ...checker.getDeclaredTypeOfSymbol(symbol).getProperties(),
      ...classType.getProperties().filter((property) => property.name !== "prototype"),
    ].some((property) =>
      (property.flags & ts.SymbolFlags.Method) === 0
        ? isHoldingObject(property)
        : checker
            .getTypeOfSymbolAtLocation(property, declaration)
            .getCallSignatures()
            .some((signature) => signature.getParameters().some(isHoldingObject)),
    ) &&
    !classType
      .getConstructSignatures()
      .some((signature) => signature.getParameters().some(isHoldingObject))
  );
};

export const listClassMembers = (options: ClassMembersOptions): ClassMember[] => {
  const checker = options.checker;
  const heap = options.heap;
  const value = options.value;
  const declaration = options.symbol.valueDeclaration;
  if (declaration === undefined || !ts.isClassLike(declaration)) {
    throw heap.refuse(`the class ${options.symbol.name}, whose code isn't known`);
  }
  const instanceType = checker.getDeclaredTypeOfSymbol(options.symbol);
  const classType = checker.getTypeOfSymbolAtLocation(options.symbol, declaration);

  const readSignature = (signatures: readonly ts.Signature[], name: string, node: ts.Node) => {
    if (signatures.length !== 1) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${name}, which has several signatures`,
        node,
      );
    }
    for (const parameter of signatures[0].getParameters()) {
      const declared = parameter.valueDeclaration;
      if (
        declared !== undefined &&
        ts.isParameter(declared) &&
        declared.initializer !== undefined &&
        isActing(declared.initializer)
      ) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove ${name}, whose default for ${parameter.name} runs code`,
          declared,
        );
      }
    }
    return options.listOpened(signatures[0], node);
  };

  const listOwned = (type: ts.Type, self: OpenedParameter | undefined): ClassMember[] =>
    type.getProperties().flatMap((property): ClassMember[] => {
      const declared = (property.declarations ?? []).filter((node) => !isLibraryNode(node));
      const node = declared[0];
      if (node === undefined || property.name === "prototype" || declared.every(isHidden))
        return [];
      const name = `${self === undefined ? "static " : ""}${property.name}`;
      if (property.name.startsWith("__@")) {
        throw new TlaTypeScriptError("tla-ts can't prove a method whose name is a symbol", node);
      }
      const opened = self === undefined ? [] : [self];
      const getOwner = (args: readonly JsValue[]) => (self === undefined ? value : args[0]);
      if ((property.flags & ts.SymbolFlags.Accessor) !== 0) {
        return declared.flatMap((accessor): ClassMember[] => {
          if (isHidden(accessor)) return [];
          if (ts.isGetAccessor(accessor)) {
            return [
              {
                name: `get ${name}`,
                node: accessor,
                isOnInstance: self !== undefined,
                opened,
                run: (args) => heap.get(getOwner(args), property.name),
              },
            ];
          }
          const written = ts.isSetAccessor(accessor) ? accessor.parameters[0] : undefined;
          if (written === undefined) return [];
          return [
            {
              name: `set ${name}`,
              node: accessor,
              isOnInstance: self !== undefined,
              opened: [...opened, { name: "value", type: checker.getTypeAtLocation(written) }],
              run: (args) => {
                heap.set(getOwner(args), property.name, args.at(-1));
                return undefined;
              },
            },
          ];
        });
      }
      const memberType = checker.getTypeOfSymbolAtLocation(property, node);
      const signatures = memberType.getCallSignatures();
      const isMethod = (property.flags & ts.SymbolFlags.Method) !== 0;
      if (isMethod || (self === undefined && signatures.length > 0)) {
        return [
          {
            name,
            node,
            isOnInstance: self !== undefined,
            opened: [...opened, ...readSignature(signatures, name, node)],
            run: (args) =>
              heap.call(
                heap.get(getOwner(args), property.name),
                getOwner(args),
                args.slice(opened.length),
              ),
          },
        ];
      }
      if (holdsMatch(checker, memberType, declaration, isFunctionType, new Set([instanceType]))) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove the field ${name}, which holds functions that a caller can run`,
          node,
        );
      }
      return [];
    });

  const signatures = classType.getConstructSignatures();
  const maker = signatures[0]?.getDeclaration();
  const isMade = maker === undefined || !isHidden(maker);
  return [
    ...(isMade
      ? [
          {
            name: "constructor",
            node: declaration,
            isOnInstance: false,
            opened: readSignature(signatures, "constructor", declaration),
            run: (args: readonly JsValue[]) => heap.construct(value, args),
          },
        ]
      : []),
    ...listOwned(instanceType, { name: "self", type: instanceType }),
    ...listOwned(classType, undefined),
  ];
};
