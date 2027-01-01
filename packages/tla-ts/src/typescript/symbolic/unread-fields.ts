import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isLocalsTypeNode } from "../spec/locals";
import { getOutermostCast, getReadKey, isAssignmentTarget } from "./read-state";

const LINK_NAMES = new Set(["__proto__", "constructor", "prototype"]);

const isUsingThis = (node: ts.Node): boolean =>
  node.kind === ts.SyntaxKind.ThisKeyword ||
  node.kind === ts.SyntaxKind.SuperKeyword ||
  ts.forEachChild(node, isUsingThis) === true;

const getStaticName = (member: ts.ClassElement) => {
  const name = member.name;
  const key = name !== undefined && ts.isComputedPropertyName(name) ? name.expression : name;
  if (key === undefined) return undefined;
  return ts.isStringLiteralLike(key) || (ts.isIdentifier(key) && key === name)
    ? key.text
    : undefined;
};

/** Creates a test of whether code sets a static field of a class that no code of the program ever reads. */
export const createUnreadFields = (files: readonly ts.SourceFile[], checker: ts.TypeChecker) => {
  const isUnread = (owner: ts.ClassDeclaration, key: string) => {
    const name = owner.name;
    const fields = owner.members.filter((member) => getStaticName(member) === key);
    const field = fields[0];
    if (
      name === undefined ||
      owner.heritageClauses !== undefined ||
      owner.modifiers !== undefined ||
      fields.length !== 1 ||
      !ts.isPropertyDeclaration(field) ||
      field.modifiers?.length !== 1 ||
      field.modifiers[0].kind !== ts.SyntaxKind.StaticKeyword ||
      LINK_NAMES.has(key) ||
      isUsingThis(owner)
    ) {
      return false;
    }
    const isRead = (node: ts.Node): boolean => {
      if (isLocalsTypeNode(node)) return false;
      if (!ts.isIdentifier(node)) return ts.forEachChild(node, isRead) === true;
      if (node.text === "eval") return true;
      if (
        node === name ||
        node.text !== name.text ||
        getValueSymbol(checker, node)?.valueDeclaration !== owner
      ) {
        return false;
      }
      const read = getReadKey(node);
      const access = getOutermostCast(getOutermostCast(node).parent);
      return (
        read === undefined || LINK_NAMES.has(read) || (read === key && !isAssignmentTarget(access))
      );
    };
    return !files.some(isRead);
  };

  return (holder: ts.Expression) => {
    const node = skipCasts(holder);
    const key = getReadKey(node);
    const owner = ts.isIdentifier(node)
      ? getValueSymbol(checker, node)?.valueDeclaration
      : undefined;
    return (
      key !== undefined &&
      owner !== undefined &&
      ts.isClassDeclaration(owner) &&
      isUnread(owner, key)
    );
  };
};
