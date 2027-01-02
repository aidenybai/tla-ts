import ts from "@typescript/typescript6";
import { isDeclared } from "./read-state";

const NOTHING: readonly ts.Identifier[] = [];

/** Lists where code declares a name. */
export type ListDeclared = (code: ts.Node, name: string) => readonly ts.Identifier[];

/** Lists where code declares a name, after one walk over the code. */
export const createDeclaredNames = (): ListDeclared => {
  const found = new Map<ts.Node, Map<string, ts.Identifier[]>>();

  const readCode = (code: ts.Node) => {
    const names = new Map<string, ts.Identifier[]>();
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && isDeclared(node)) {
        const known = names.get(node.text);
        if (known === undefined) names.set(node.text, [node]);
        else known.push(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(code);
    found.set(code, names);
    return names;
  };

  return (code, name) => (found.get(code) ?? readCode(code)).get(name) ?? NOTHING;
};
