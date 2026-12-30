import { formatName, getClosing } from "./format";
import type { Axiom } from "./table";

export interface EncodingSession {
  caseErrors: number;
  /** Whether tla-ts 0.0.37 would give two different bodies one symbol. */
  isSymbolAmbiguous?: boolean;
}

interface Flattened {
  symbol: string;
  kind: string;
  visit: string;
  getLines: (axioms: Set<string>) => string[];
}

interface OmittedFact {
  omitted: string;
}

export type Entry = string | Flattened | OmittedFact;

export const getDepth = (variable: string) => Number(variable.slice(variable.lastIndexOf("#") + 1));

export const UNPRIMABLE = "?unprimable";

export const removeUnprimable = (text: string): string => {
  const start = text.indexOf(`(${UNPRIMABLE} `);
  if (start === -1) return text;
  const end = getClosing(text, start);
  return (
    text.slice(0, start) +
    removeUnprimable(text.slice(start + UNPRIMABLE.length + 2, end)) +
    removeUnprimable(text.slice(end + 1))
  );
};

// Deviation from tlapm: two bodies can share a symbol only if they use its outer variables in the same places.
const getFlatKey = (text: string, free: string[], depth: number) =>
  /\((forall|exists|ite|let) /.test(text)
    ? undefined
    : text.replace(/[^\s()]+#(\d+)/g, (variable, found: string) =>
        Number(found) < depth
          ? `#${free.indexOf(variable) - free.length}`
          : `#${Number(found) - depth}`,
      );

interface Site {
  depth: number;
  isOmitted: boolean;
}

export const createFlattener = (session: EncodingSession) => {
  const flattened = new Map<string, Flattened>();
  const flatKeys = new Map<string, Flattened>();
  const sharedKeys = new Map<string, string>();
  let blueprintCount = 0;
  const introduced: Flattened[] = [];

  const flatten = (
    kind: string,
    visit: string,
    free: string[],
    site: Site,
    getAxioms: (symbol: string, axioms: Set<string>) => Axiom[],
    sorts: string[],
    name = `TLA__${kind}`,
  ) => {
    if (site.isOmitted) {
      const symbol = formatName(`${name}_omitted_${flattened.size}`);
      flattened.set(symbol, { symbol, kind, visit: removeUnprimable(visit), getLines: () => [] });
      return symbol;
    }
    const key = getFlatKey(`${name} ${visit}`, free, site.depth);
    // tlapm's Flatten.new_bp_id counts every application, even one that reuses a symbol.
    blueprintCount++;
    if (key !== undefined) {
      const sharedKey = key.replace(/#-\d+/g, "#");
      const first = sharedKeys.get(sharedKey);
      if (first === undefined) sharedKeys.set(sharedKey, key);
      session.isSymbolAmbiguous ||= first !== undefined && first !== key;
    }
    const known = key === undefined ? undefined : flatKeys.get(key);
    if (known) return known.symbol;
    const raw = `${name}_flatnd_${blueprintCount}`;
    const symbol = formatName(raw);
    const flat: Flattened = {
      symbol,
      kind,
      visit: removeUnprimable(visit),
      getLines: (axioms) => [
        `(declare-fun ${symbol} (${sorts.join(" ")}) Idv)`,
        ...getAxioms(symbol, axioms).map(
          (entry) =>
            `(assert (! ${removeUnprimable(entry.formula ?? "")} :named |${entry.label} ${raw}|))`,
        ),
      ],
    };
    if (key !== undefined) flatKeys.set(key, flat);
    flattened.set(symbol, flat);
    introduced.push(flat);
    return symbol;
  };

  const takeIntroduced = () => introduced.splice(0);

  return { flattened, flatten, takeIntroduced };
};
