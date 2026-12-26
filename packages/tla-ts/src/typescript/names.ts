const KEYWORDS = new Set([
  "ACTION",
  "ASSUME",
  "ASSUMPTION",
  "AXIOM",
  "BY",
  "CASE",
  "CHOOSE",
  "CONSTANT",
  "CONSTANTS",
  "COROLLARY",
  "DEF",
  "DEFINE",
  "DEFS",
  "DOMAIN",
  "ELSE",
  "ENABLED",
  "EXCEPT",
  "EXTENDS",
  "HAVE",
  "HIDE",
  "IF",
  "IN",
  "INSTANCE",
  "LAMBDA",
  "LEMMA",
  "LET",
  "LOCAL",
  "MODULE",
  "NEW",
  "OBVIOUS",
  "OMITTED",
  "ONLY",
  "OTHER",
  "PICK",
  "PROOF",
  "PROPOSITION",
  "PROVE",
  "QED",
  "RECURSIVE",
  "SF_",
  "STATE",
  "SUBSET",
  "SUFFICES",
  "TAKE",
  "TEMPORAL",
  "THEN",
  "THEOREM",
  "UNCHANGED",
  "UNION",
  "USE",
  "VARIABLE",
  "VARIABLES",
  "WF_",
  "WITH",
  "WITNESS",
]);

const STANDARD_OPERATORS = [
  "BOOLEAN",
  "FALSE",
  "STRING",
  "TRUE",
  "Nat",
  "Int",
  "Seq",
  "Len",
  "Append",
  "Head",
  "Tail",
  "SubSeq",
  "SelectSeq",
  "Cardinality",
  "IsFiniteSet",
];

const RESERVED = new Set([
  ...KEYWORDS,
  ...STANDARD_OPERATORS,
  "Print",
  "PrintT",
  "Assert",
  "JavaTime",
  "TLCGet",
  "TLCSet",
  "Permutations",
  "SortSeq",
  "RandomElement",
  "Any",
  "ToString",
  "TLCEval",
  "Init",
  "Next",
  "Spec",
  "vars",
  "Ref",
  "Big",
  "Limbs",
  "BuiltIns",
  "UsedBuiltIns",
  "ConstantFunctions",
  "UsedConstantFunctions",
  "SourceTexts",
  "UsedSourceTexts",
  "Null",
  "Undefined",
  "Unresolvable",
  "Perms",
  "Rem",
  "Quot",
]);

export interface Names {
  getFresh: (base: string) => string;
  getFreshIndex: (base: string) => number;
  getNextIndices: () => ReadonlyMap<string, number>;
  setNextIndices: (indices: ReadonlyMap<string, number>) => void;
}

const FIELD_NAME = /^(?![SW]F_)\w*[A-Za-z]\w*$/;

export const isFieldName = (name: string) => FIELD_NAME.test(name) && !KEYWORDS.has(name);

export const isDefinitionName = (name: string) =>
  isFieldName(name) && !STANDARD_OPERATORS.includes(name);

const NUMBERED_NAME = /^(.+)_([1-9]\d*)$/;

const getNameBase = (base: string) => {
  const sanitized = base.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[A-Za-z_]/.test(sanitized) && /[A-Za-z]/.test(sanitized) ? sanitized : `v${sanitized}`;
};

const getNumberedName = (name: string, index: number) => (index === 0 ? name : `${name}_${index}`);

export const getFreshName = (base: string, index: number) =>
  getNumberedName(getNameBase(base), index);

export const createNames = (reserved: ReadonlySet<string>): Names => {
  let nextIndices = new Map<string, number>();
  const numberedBases = new Set<string>();
  const addNumberedBase = (name: string) => {
    const numbered = NUMBERED_NAME.exec(name);
    if (numbered !== null) numberedBases.add(numbered[1]);
  };
  for (const name of RESERVED) addNumberedBase(name);
  for (const name of reserved) addNumberedBase(name);
  const isUsed = (candidate: string, index: number) => {
    const numbered = index === 0 ? NUMBERED_NAME.exec(candidate) : null;
    return (
      nextIndices.has(candidate) ||
      (numbered !== null && (nextIndices.get(numbered[1]) ?? 0) > Number(numbered[2]))
    );
  };
  const getIndex = (name: string, index: number): number => {
    if (index > 0 && !numberedBases.has(name)) return index;
    const candidate = getNumberedName(name, index);
    return isUsed(candidate, index) || RESERVED.has(candidate) || reserved.has(candidate)
      ? getIndex(name, index + 1)
      : index;
  };
  const takeIndex = (name: string) => {
    const nextIndex = nextIndices.get(name);
    if (nextIndex === undefined) addNumberedBase(name);
    const index = getIndex(name, nextIndex ?? 0);
    nextIndices.set(name, index + 1);
    return index;
  };
  return {
    getFresh: (base) => {
      const name = getNameBase(base);
      return getNumberedName(name, takeIndex(name));
    },
    getFreshIndex: (base) => takeIndex(getNameBase(base)),
    getNextIndices: () => new Map(nextIndices),
    setNextIndices: (indices) => {
      nextIndices = new Map(indices);
    },
  };
};
