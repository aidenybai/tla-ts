import ts from "@typescript/typescript6";
import { isLibraryNode, isTypeReference, skipCasts } from "../context";
import { CORE_PRELUDE } from "../core-prelude";

export type SkippedKind = "effect" | "layer" | "effect function" | "function" | "package" | "any";

const EFFECT_PROPERTY = /^(~effect\/Effect|__@EffectTypeId@\d+)$/;

const LAYER_PROPERTY = /^(~effect\/Layer|__@LayerTypeId@\d+)$/;

const DATA_PROPERTY = /^(stack|~effect\/Context\/Service|__@TagTypeId@\d+)$/;

const RESULT_TAG = /^(None|Some|Left|Right|Success|Failure)$/;

const UNTYPED = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive;

export const isInProgram = (node: ts.Node) => !node.getSourceFile().isDeclarationFile;

const isInPackage = (node: ts.Node) =>
  !isInProgram(node) && !isLibraryNode(node) && node.getSourceFile().fileName !== CORE_PRELUDE.path;

interface FoundKind {
  kind: SkippedKind;
  isHidden: boolean;
}

export interface ExportKinds {
  getKind: (type: ts.Type, declaration: ts.Node) => FoundKind | undefined;
  getHiddenType: (declaration: ts.Node) => ts.Type | undefined;
  isEffect: (type: ts.Type) => boolean;
  isLayer: (type: ts.Type) => boolean;
}

export const resolveAlias = (checker: ts.TypeChecker, symbol: ts.Symbol) =>
  (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol);

export const getSignatures = (type: ts.Type) =>
  (type.isUnion() ? type.types : [type]).flatMap((member) => member.getCallSignatures());

export const getWritten = (declaration: ts.Node) =>
  ts.isVariableDeclaration(declaration) ||
  ts.isPropertyAssignment(declaration) ||
  ts.isPropertyDeclaration(declaration)
    ? declaration.initializer
    : ts.isExportAssignment(declaration)
      ? declaration.expression
      : ts.isShorthandPropertyAssignment(declaration)
        ? declaration.name
        : undefined;

export const createKindReader = (
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
): ExportKinds => {
  const hasProperty = (type: ts.Type, name: RegExp): boolean =>
    type.isUnion()
      ? type.types.some((member) => hasProperty(member, name))
      : checker.getPropertiesOfType(type).some((property) => name.test(property.name));
  const isResult = (type: ts.Type) => {
    const tag = checker.getPropertyOfType(type, "_tag");
    const tagType = tag && checker.getTypeOfSymbol(tag);
    return tagType?.isStringLiteral() === true && RESULT_TAG.test(tagType.value);
  };
  const isEffect = (type: ts.Type): boolean =>
    type.isUnion()
      ? type.types.some(isEffect)
      : hasProperty(type, EFFECT_PROPERTY) && !hasProperty(type, DATA_PROPERTY) && !isResult(type);
  const isLayer = (type: ts.Type) => hasProperty(type, LAYER_PROPERTY);
  const holdsFunction = (type: ts.Type) =>
    [type, ...(isTypeReference(type) ? checker.getTypeArguments(type) : [])]
      .flatMap((held) => getSignatures(checker.getNonNullableType(held)))
      .flatMap((signature) => signature.getDeclaration() ?? [])
      .some(isInProgram);
  const isPackageObject = (type: ts.Type) =>
    type.symbol?.declarations?.some(isInPackage) === true &&
    type.getConstructSignatures().length === 0;
  const isGivenFunction = (node: ts.CallExpression | ts.NewExpression): boolean =>
    (node.arguments ?? []).some((argument) => isFunctionGiven(argument, [])) ||
    (ts.isPropertyAccessExpression(node.expression) &&
      ts.isCallExpression(node.expression.expression) &&
      isGivenFunction(node.expression.expression));
  const isFunctionGiven = (written: ts.Expression, read: readonly ts.Node[]): boolean => {
    const node = skipCasts(written);
    if (ts.isObjectLiteralExpression(node)) {
      return node.properties.some((property) =>
        ts.isPropertyAssignment(property)
          ? isFunctionGiven(property.initializer, read)
          : ts.isSpreadAssignment(property)
            ? isFunctionGiven(property.expression, read)
            : ts.isShorthandPropertyAssignment(property)
              ? isFunctionGiven(property.name, read)
              : true,
      );
    }
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.some((element) => isFunctionGiven(element, read));
    }
    if (ts.isSpreadElement(node)) return isFunctionGiven(node.expression, read);
    const type = checker.getTypeAtLocation(node);
    if (holdsFunction(type)) return true;
    if (ts.isCallOrNewExpression(node)) {
      return (getSignatures(type).length > 0 || isPackageObject(type)) && isGivenFunction(node);
    }
    if (!ts.isIdentifier(node)) return false;
    const declaration = getSymbol(node)?.valueDeclaration;
    return (
      declaration !== undefined &&
      !read.includes(declaration) &&
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined &&
      isFunctionGiven(declaration.initializer, [...read, declaration])
    );
  };
  const isGivenAtLoad = (declaration: ts.Node) =>
    declaration.getSourceFile().statements.some((statement) => {
      if (!ts.isExpressionStatement(statement)) return false;
      const written = skipCasts(statement.expression);
      if (!ts.isCallExpression(written)) return false;
      let call: ts.Expression = written;
      while (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)) {
        const receiver = call.expression.expression;
        if (
          ts.isIdentifier(receiver) &&
          getSymbol(receiver)?.declarations?.some((found) => found === declaration) === true
        ) {
          return isGivenFunction(written);
        }
        call = receiver;
      }
      return false;
    });
  const readKind = (declared: ts.Type, declaration: ts.Node): SkippedKind | undefined => {
    if (declared.flags & ts.TypeFlags.Any) return "any";
    const type = checker.getNonNullableType(declared);
    const signatures = getSignatures(type);
    if (signatures.length > 0) {
      return signatures.some((signature) => isEffect(signature.getReturnType()))
        ? "effect function"
        : "function";
    }
    if (type.getConstructSignatures().length > 0) return undefined;
    if (isEffect(type)) return "effect";
    if (isLayer(type)) return "layer";
    const written = getWritten(declaration);
    return isPackageObject(type) &&
      ((written !== undefined && isFunctionGiven(written, [])) || isGivenAtLoad(declaration))
      ? "package"
      : undefined;
  };
  const getHiddenType = (declaration: ts.Node) => {
    if (!ts.isVariableDeclaration(declaration) || declaration.initializer === undefined) {
      return undefined;
    }
    const written = skipCasts(declaration.initializer);
    return declaration.type === undefined && written === declaration.initializer
      ? undefined
      : checker.getTypeAtLocation(written);
  };
  const getKind: ExportKinds["getKind"] = (declared, declaration) => {
    const kind = readKind(declared, declaration);
    const hidden = kind === undefined || kind === "any" ? getHiddenType(declaration) : undefined;
    const hiddenKind = hidden && readKind(hidden, declaration);
    return hiddenKind !== undefined && (hiddenKind !== "any" || declared.flags & UNTYPED)
      ? { kind: hiddenKind, isHidden: true }
      : kind && { kind, isHidden: false };
  };
  return { getKind, getHiddenType, isEffect, isLayer };
};
