import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { getAnyFunction, getThisParameter, skipCasts } from "../context";
import { isLibraryNode } from "./class-members";

export interface DeclaredThis {
  type: ts.Type;
  /** Whether the proof can call the code with every value of the type. */
  isCovered: boolean;
}

const isReadingThis = (node: ts.Node): boolean =>
  !ts.isTypeNode(node) &&
  (node.kind === ts.SyntaxKind.ThisKeyword ||
    node.kind === ts.SyntaxKind.SuperKeyword ||
    (ts.isIdentifier(node) &&
      (node.text === "eval" || (node.text === "this" && !ts.isParameter(node.parent)))) ||
    ts.forEachChild(node, isReadingThis) === true);

const isReadingContext = (spec: ts.Expression) => {
  const rule = skipCasts(spec);
  const context = ts.isArrowFunction(rule) ? rule.parameters[0] : undefined;
  if (context === undefined || !ts.isObjectBindingPattern(context.name)) return true;
  const isOpen = context.name.elements.some(
    (element) =>
      element.dotDotDotToken !== undefined ||
      (element.propertyName !== undefined && !ts.isIdentifier(element.propertyName)),
  );
  return isOpen || isReadingThis(rule);
};

const findCode = (declaration: ts.Declaration | undefined) =>
  declaration !== undefined && ts.isMethodDeclaration(declaration)
    ? declaration
    : getAnyFunction(declaration);

const isBuiltinObject = (checker: ts.TypeChecker, type: ts.Type) =>
  type.getSymbol()?.declarations?.some(isLibraryNode) === true &&
  type.getCallSignatures().length === 0 &&
  !checker.isArrayType(type) &&
  !checker.isTupleType(type);

/** Gets the this that a function declares, or undefined where no value of it changes a call. */
export const readDeclaredThis = (
  checker: ts.TypeChecker,
  signature: ts.Signature | undefined,
  declaration: ts.Declaration | undefined,
): DeclaredThis | undefined => {
  const signed: ts.SignatureDeclaration | undefined = signature?.getDeclaration();
  const parameter = signed === undefined ? undefined : getThisParameter(signed);
  if (parameter === undefined) return undefined;
  const type = checker.getTypeAtLocation(parameter);
  const members = type.isUnion() ? type.types : [type];
  const isAbsent = members.every(
    (member) => (member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0,
  );
  const code = findCode(declaration);
  if (isAbsent || (code?.body !== undefined && !isReadingThis(code))) return undefined;
  return { type, isCovered: !members.some((member) => isBuiltinObject(checker, member)) };
};

/** Gets the this that the function of a lowered contract declares. */
export const readContractThis = (checker: ts.TypeChecker, node: ts.Node) => {
  const call = getAnyFunction(node)?.body;
  if (call === undefined || !ts.isCallExpression(call)) return undefined;
  const subject = call.arguments[0];
  const signature = checker.getTypeAtLocation(subject).getCallSignatures().at(-1);
  const declaration = isReadingContext(call.arguments[3])
    ? undefined
    : getValueSymbol(checker, subject)?.valueDeclaration;
  return readDeclaredThis(checker, signature, declaration);
};
