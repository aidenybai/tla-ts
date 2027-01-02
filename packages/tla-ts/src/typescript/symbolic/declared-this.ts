import ts from "@typescript/typescript6";
import type { CompileOptions } from "../../compile";
import { getValueSymbol } from "../../contracts/subject";
import { createLanguageSystem } from "../../contracts/language-system";
import { getAnyFunction, getThisParameter, skipCasts } from "../context";
import { createProgram, getProgramLibrary } from "../program";
import { listExports } from "../proof-translate";
import { getProgramSystem } from "../system";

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

/** Gets the type of this that a proof of a function has to cover, or undefined where no value of this changes a call. */
export const getCoveredThis = (
  checker: ts.TypeChecker,
  signature: ts.Signature | undefined,
  declaration: ts.Declaration | undefined,
): ts.Type | undefined => {
  const signed: ts.SignatureDeclaration | undefined = signature?.getDeclaration();
  const parameter = signed === undefined ? undefined : getThisParameter(signed);
  if (parameter === undefined) return undefined;
  const type = checker.getTypeAtLocation(parameter);
  const isAbsent = (type.isUnion() ? type.types : [type]).every(
    (member) => (member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0,
  );
  const code = findCode(declaration);
  const isUnread = code?.body !== undefined && !isReadingThis(code);
  return isAbsent || isUnread ? undefined : type;
};

/** Gets the type of this for a lowered contract, whose function takes this as its first parameter. */
export const getContractThis = (checker: ts.TypeChecker, node: ts.Node, self: ts.Type) => {
  const call = getAnyFunction(node)?.body;
  const isMethod = (self.flags & ts.TypeFlags.Unknown) === 0;
  const unchanged = isMethod ? self : checker.getUndefinedType();
  if (call === undefined || !ts.isCallExpression(call)) return unchanged;
  const subject = call.arguments[0];
  const signature = checker.getTypeAtLocation(subject).getCallSignatures().at(-1);
  const declaration = isReadingContext(call.arguments[3])
    ? undefined
    : getValueSymbol(checker, subject)?.valueDeclaration;
  return getCoveredThis(checker, signature, declaration) ?? unchanged;
};

/** Whether an exported function or a method of an exported class reads a this that the compiled spec never passes. */
export const hasUnpassedThis = (options: CompileOptions) => {
  const fileName = (options.fileName ?? "spec.ts").replaceAll("\\", "/");
  const program = createProgram(
    options.source,
    fileName,
    getProgramLibrary(options),
    createLanguageSystem(getProgramSystem(options, fileName), "prove-import"),
  );
  const checker = program.checker;
  const sourceFile = program.sourceFile;
  const isUnpassed = (symbol: ts.Symbol) =>
    checker
      .getTypeOfSymbolAtLocation(symbol, sourceFile)
      .getCallSignatures()
      .some(
        (signature) => getCoveredThis(checker, signature, symbol.valueDeclaration) !== undefined,
      );
  return listExports(sourceFile, checker).some((held) => {
    const symbol =
      (held.symbol.flags & ts.SymbolFlags.Alias) === 0
        ? held.symbol
        : checker.getAliasedSymbol(held.symbol);
    const type = checker.getTypeOfSymbolAtLocation(symbol, sourceFile);
    const members = type
      .getConstructSignatures()
      .flatMap((signature) => signature.getReturnType().getProperties());
    return [symbol, ...type.getProperties(), ...members].some(isUnpassed);
  });
};
