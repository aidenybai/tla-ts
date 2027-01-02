import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { isAssignment, isUpdate } from "../../contracts/subject";
import { isTypeReference } from "../context";
import { CORE_PRELUDE } from "../core-prelude";
import { readDeclaredThis, type DeclaredThis } from "./declared-this";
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
  receiver?: DeclaredThis;
  run: (args: readonly JsValue[]) => JsValue;
}

interface ClassMembersOptions {
  checker: ts.TypeChecker;
  heap: Heap;
  symbol: ts.Symbol;
  value: JsObject;
  listOpened: (signature: ts.Signature, node: ts.Node) => OpenedParameter[];
}

export const isLibraryNode = (node: ts.Node) => {
  const fileName = node.getSourceFile().fileName;
  return fileName === CORE_PRELUDE.path || /(?:^|\/)lib\.[\w.]*d\.ts$/.test(fileName);
};

const isHidden = (declaration: ts.Declaration) => {
  const name = ts.getNameOfDeclaration(declaration);
  return (
    (ts.getCombinedModifierFlags(declaration) &
      (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !==
      0 ||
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

const holdsFunction = (
  checker: ts.TypeChecker,
  type: ts.Type,
  node: ts.Node,
  seen: Set<ts.Type>,
): boolean => {
  if (seen.has(type)) return false;
  seen.add(type);
  if (type.isUnionOrIntersection()) {
    return type.types.some((part) => holdsFunction(checker, part, node, seen));
  }
  if ((type.flags & (ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive)) === 0) {
    return (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
  }
  if (type.getCallSignatures().length + type.getConstructSignatures().length > 0) return true;
  const owner = type.getSymbol()?.declarations?.[0];
  if (checker.isArrayLikeType(type) || (owner !== undefined && isLibraryNode(owner))) {
    return (
      isTypeReference(type) &&
      checker.getTypeArguments(type).some((part) => holdsFunction(checker, part, node, seen))
    );
  }
  return type
    .getProperties()
    .some((property) =>
      holdsFunction(checker, checker.getTypeOfSymbolAtLocation(property, node), node, seen),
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
          holdsFunction(
            checker,
            checker.getTypeOfSymbolAtLocation(property, declaration),
            declaration,
            new Set([type]),
          ),
      )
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
        const listed = readSignature(signatures, name, node);
        const declaredThis = readDeclaredThis(checker, signatures[0], node);
        const receiver =
          declaredThis === undefined || checker.isTypeAssignableTo(declaredThis.type, type)
            ? undefined
            : declaredThis;
        if (receiver?.isCovered === true) {
          return [
            {
              name,
              node,
              isOnInstance: self !== undefined,
              opened: [{ name: "self", type: receiver.type }, ...listed],
              receiver,
              run: (args) => {
                const holder = self === undefined ? value : heap.get(value, "prototype");
                return heap.call(heap.get(holder, property.name), args[0], args.slice(1));
              },
            },
          ];
        }
        return [
          {
            name,
            node,
            isOnInstance: self !== undefined,
            opened: [...opened, ...listed],
            receiver,
            run: (args) =>
              heap.call(
                heap.get(getOwner(args), property.name),
                getOwner(args),
                args.slice(opened.length),
              ),
          },
        ];
      }
      if (holdsFunction(checker, memberType, declaration, new Set([instanceType]))) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove the field ${name}, which holds functions that a caller can run`,
          node,
        );
      }
      return [];
    });

  const signatures = classType.getConstructSignatures();
  const maker = signatures[0]?.getDeclaration();
  const isMade =
    (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Abstract) === 0 &&
    (maker === undefined || !isHidden(maker));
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
