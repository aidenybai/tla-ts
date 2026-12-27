import ts from "@typescript/typescript6";
import type { ProgramFile } from "./specialize";

const SK = ts.SyntaxKind;

export interface EnvironmentReads {
  names: Set<string>;
  isListed: boolean;
  isWhole: boolean;
}

const KEY_METHODS = new Set(["ownKeys", "getOwnPropertyNames"]);
// Object.keys reads the descriptor of each key, which holds its value.
const VALUE_METHODS = new Set(["keys", "entries", "values", "assign", "getOwnPropertyDescriptors"]);
const NAME_METHODS = new Set(["hasOwn", "has", "get", "getOwnPropertyDescriptor"]);

/** Finds the variables of process.env that the files name, and whether they list its names. */
export const getEnvironmentReads = (
  files: readonly ProgramFile[],
  isFolded: boolean,
): EnvironmentReads => {
  const reads: EnvironmentReads = { names: new Set(), isListed: false, isWhole: false };
  for (const file of files) {
    const text = file.rawText ?? file.sourceFile.text;
    if (file.kind === "json" || !/\bprocess\b/.test(text) || !/\benv\b/.test(text)) continue;
    const aliases = new Set(["env"]);
    const isEnvironment = (node: ts.Expression): boolean =>
      ts.isParenthesizedExpression(node)
        ? isEnvironment(node.expression)
        : ts.isIdentifier(node)
          ? aliases.has(node.text)
          : ts.isPropertyAccessExpression(node) && node.name.text === "env";
    const addPattern = (pattern: ts.ObjectBindingPattern) => {
      for (const element of pattern.elements) {
        const name = element.propertyName ?? element.name;
        if (element.dotDotDotToken !== undefined) reads.isWhole = true;
        else if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) reads.names.add(name.text);
      }
    };
    const isFoldedRead = (node: ts.PropertyAccessExpression) =>
      isFolded &&
      !ts.isDeleteExpression(node.parent) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "process";
    const visitCall = (node: ts.CallExpression) => {
      const environment = node.arguments.findIndex(isEnvironment);
      if (environment === -1 || !ts.isPropertyAccessExpression(node.expression)) return;
      const method = node.expression.name.text;
      const name = node.arguments.at(environment + 1);
      if (KEY_METHODS.has(method)) reads.isListed = true;
      if (VALUE_METHODS.has(method)) reads.isWhole = true;
      if (NAME_METHODS.has(method) && name !== undefined && ts.isStringLiteralLike(name)) {
        reads.names.add(name.text);
      }
    };
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && node.initializer && isEnvironment(node.initializer)) {
        if (ts.isIdentifier(node.name)) aliases.add(node.name.text);
        if (ts.isObjectBindingPattern(node.name)) addPattern(node.name);
      } else if (ts.isPropertyAccessExpression(node) && isEnvironment(node.expression)) {
        if (!isFoldedRead(node)) reads.names.add(node.name.text);
      } else if (ts.isElementAccessExpression(node) && isEnvironment(node.expression)) {
        if (ts.isStringLiteralLike(node.argumentExpression)) {
          reads.names.add(node.argumentExpression.text);
        }
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === SK.InKeyword) {
        if (ts.isStringLiteralLike(node.left) && isEnvironment(node.right)) {
          reads.names.add(node.left.text);
        }
      } else if (ts.isSpreadAssignment(node)) {
        if (isEnvironment(node.expression)) reads.isWhole = true;
      } else if (ts.isCallExpression(node)) {
        visitCall(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(file.ensureSourceFile?.() ?? file.sourceFile);
  }
  return reads;
};
