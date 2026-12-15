import { formatName } from "./format";

interface QuantifierScope {
  depth: number;
  exits: (() => void)[];
}

interface LetScope {
  depth: number;
  names: number[];
}

const getLetNames = (tokens: RegExpMatchArray[], start: number) => {
  const names: number[] = [];
  let position = start;
  let depth = 0;
  do {
    const token = tokens[position][0];
    if (token === "(") depth++;
    if (token === ")") depth--;
    if (token === "(" && depth === 2) names.push(position + 1);
    position++;
  } while (depth > 0);
  return { names, end: position - 1 };
};

export interface Identifier {
  base: string;
  salt: number;
  name: string;
}

const getSaltedName = (base: string, salt: number) => (salt === 0 ? base : `${base}_${salt}`);

export const createContext = () => {
  const salts = new Map<string, number>();
  const names = new Set<string>();
  const adjoin = (raw: string): Identifier => {
    const base = formatName(raw);
    let salt = (salts.get(base) ?? -1) + 1;
    let name = getSaltedName(base, salt);
    while (names.has(name)) {
      salt++;
      name = getSaltedName(base, salt);
    }
    return { base, salt, name };
  };
  const enter = (identifier: Identifier) => {
    const previous = salts.get(identifier.base);
    salts.set(identifier.base, identifier.salt);
    names.add(identifier.name);
    return () => {
      names.delete(identifier.name);
      if (previous === undefined) salts.delete(identifier.base);
      else salts.set(identifier.base, previous);
    };
  };
  return { names, adjoin, enter };
};

export const createPrinter = (declared: Map<string, Identifier>) => {
  const context = createContext();
  return (line: string) => {
    const declaration = /^\(declare-fun (\S+)/.exec(line)?.[1];
    if (declaration !== undefined) {
      const identifier = declared.get(declaration);
      if (identifier) context.enter(identifier);
      else context.names.add(declaration);
      return line;
    }
    if (!line.includes("forall") && !line.includes("exists") && !line.includes("let")) {
      return line;
    }
    const tokens = [...line.matchAll(/\|[^|]*\||[()]|[^\s()|]+/g)];
    const replacements = new Map<number, string>();
    const renames = new Map<string, string[]>();
    const scopes: QuantifierScope[] = [];
    const lets = new Map<number, LetScope>();
    const bindName = (index: number, scope: QuantifierScope) => {
      const raw = tokens[index][0];
      const identifier = context.adjoin(raw.replace(/(:\w+)?#\d+$/, ""));
      let stack = renames.get(raw);
      if (stack === undefined) {
        stack = [identifier.name];
        renames.set(raw, stack);
      } else {
        stack.push(identifier.name);
      }
      const targetStack = stack;
      scope.exits.push(context.enter(identifier), () => {
        targetStack.pop();
      });
      replacements.set(index, identifier.name);
    };
    let position = 0;
    let depth = 0;
    while (position < tokens.length) {
      const token = tokens[position][0];
      if (token === "(" && tokens[position + 1]?.[0] === "let") {
        const found = getLetNames(tokens, position + 2);
        lets.set(found.end, { depth: depth + 1, names: found.names });
      }
      const isQuantifier =
        token === "(" &&
        (tokens[position + 1]?.[0] === "forall" || tokens[position + 1]?.[0] === "exists") &&
        tokens[position + 2]?.[0] === "(";
      if (isQuantifier) {
        depth++;
        const scope: QuantifierScope = { depth, exits: [] };
        scopes.push(scope);
        position += 3;
        while (tokens[position]?.[0] === "(") {
          bindName(position + 1, scope);
          position += 4;
        }
        position++;
        continue;
      }
      if (token === "(") depth++;
      if (token === ")") {
        if (scopes.at(-1)?.depth === depth)
          for (const exit of scopes.pop()?.exits.toReversed() ?? []) exit();
        depth--;
      }
      const renameStack = renames.get(token);
      if (renameStack !== undefined && renameStack.length > 0) {
        replacements.set(position, renameStack[renameStack.length - 1]);
      }
      // tlapm names a LET's definitions in order, though it prints them last first.
      const letScope = lets.get(position);
      if (letScope !== undefined) {
        const scope: QuantifierScope = { depth: letScope.depth, exits: [] };
        for (let idx = letScope.names.length - 1; idx >= 0; idx--) {
          bindName(letScope.names[idx], scope);
        }
        scopes.push(scope);
      }
      position++;
    }
    if (replacements.size === 0) return line;
    return tokens
      .map((match, index) => {
        const end = tokens[index + 1]?.index ?? line.length;
        return `${replacements.get(index) ?? match[0]}${line.slice(match.index + match[0].length, end)}`;
      })
      .join("");
  };
};
