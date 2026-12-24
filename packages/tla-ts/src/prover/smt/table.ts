import { compareValues } from "../ocaml";
import { preResolveStaticFormula } from "./context";
import { formatLabel } from "./format";

const CONSTANT_AXIOMS = [
  "ChooseDef",
  "ChooseExt",
  "SetExt",
  "SubsetEqDef",
  "SubsetEqIntro",
  "SubsetEqElim",
  "UnionDef",
  "UnionIntro",
  "UnionElim",
  "SubsetDef",
  "SubsetDefAlt",
  "SubsetIntro",
  "SubsetElim",
  "CupDef",
  "CapDef",
  "SetMinusDef",
  "SetStDef",
  "NatSetDef",
  "IntPlusTyping",
  "IntUminusTyping",
  "IntMinusTyping",
  "IntTimesTyping",
  "IntQuotientTyping",
  "IntRemainderTyping",
  "IntExpTyping",
  "NatPlusTyping",
  "NatTimesTyping",
  "IntRangeDef",
  "NonNegIsPos",
  "LteqReflexive",
  "LteqTransitive",
  "LteqAntisym",
  "FunExt",
  "FunConstrIsafcn",
  "FunSetDef",
  "FunSetIntro",
  "FunSetElim1",
  "FunSetElim2",
  "FunSetImIntro",
  "FunSetSubs",
  "FunDomDef",
  "FunAppDef",
  "FunTyping",
  "FunExceptIsafcn",
  "FunExceptDomDef",
  "FunExceptAppDef1",
  "FunExceptAppDef2",
  "FunExceptTyping",
  "FunImDef",
  "FunImIntro",
  "FunImElim",
  "SeqSetIntro",
  "SeqSetElim1",
  "SeqSetElim2",
  "SeqLenDef",
  "SeqCatTyping",
  "SeqCatLen",
  "SeqCatApp1",
  "SeqCatApp2",
  "SeqAppendTyping",
  "SeqAppendLen",
  "SeqAppendApp1",
  "SeqAppendApp2",
  "SeqHeadDef",
  "SeqTailTyping",
  "SeqTailLen",
  "SeqTailApp",
  "SeqSubseqTyping",
  "SeqSubseqLen",
  "SeqSubseqApp",
  "SeqSelectseqTyping",
  "SeqSelectseqLen",
  "SeqSelectseqNil",
  "SeqSelectseqApp",
  "SeqSelectseqAppend",
  "DisjointTrigger",
  "EmptyComprehensionTrigger",
  "CompareSetOfTrigger",
];

const BLOCK_AXIOMS = [
  "EnumDef",
  "EnumDefIntro",
  "EnumDefElim",
  "SetOfDef",
  "SetOfIntro",
  "SetOfElim",
  "StrLitIsstr",
  "StrLitDistinct",
  "IntLitIsint",
  "IntLitDistinct",
  "IntLitZeroCmp",
  "TupIsafcn",
  "TupDomDef",
  "TupAppDef",
  "TupExcept",
  "ProductDef",
  "ProductIntro",
  "ProductElim",
  "RecIsafcn",
  "RecDomDef",
  "RecAppDef",
  "RecExcept",
  "RecSetDef",
  "RecSetIntro",
  "RecSetElim",
  "SeqTupTyping",
  "SeqTupLen",
  "CastInj",
  "CastInjAlt",
  "TypeGuard",
  "TypeGuardIntro",
  "TypeGuardElim",
  "Typing",
  "ExtTrigEqDef",
  "ExtTrigEqTrigger",
  "AssertIsSetOf",
];

export const TYPED_SYMBOLS = [
  "TIntPlus",
  "TIntUminus",
  "TIntMinus",
  "TIntTimes",
  "TIntQuotient",
  "TIntRemainder",
  "TIntLteq",
];

const AXIOM_RANKS = new Map<string, number>();
for (let i = 0; i < CONSTANT_AXIOMS.length; i++) AXIOM_RANKS.set(CONSTANT_AXIOMS[i], i);
for (let i = 0; i < BLOCK_AXIOMS.length; i++)
  AXIOM_RANKS.set(BLOCK_AXIOMS[i], CONSTANT_AXIOMS.length + i);
const MISSING_AXIOM_RANK = CONSTANT_AXIOMS.length - 1;

export type AxiomArgument = number | bigint | string | AxiomArgument[];

export interface Axiom {
  name: string;
  args: AxiomArgument[];
  label: string;
  formula: string | undefined;
  resolvedFormula?: string;
  boundNames?: readonly string[];
  key: string;
  rank: number;
}

const serializeArgs = (args: AxiomArgument[]): string =>
  JSON.stringify(args, (_key, value: unknown) => (typeof value === "bigint" ? `${value}n` : value));

export const axiom = (
  name: string,
  args: AxiomArgument[],
  formula: string | undefined,
  label?: string,
): Axiom => {
  const entry: Axiom = {
    name,
    args,
    label: formatLabel(label ?? (args.length === 0 ? name : [name, ...args.flat()].join(" "))),
    formula,
    key: args.length === 0 ? `${name} []` : `${name} ${serializeArgs(args)}`,
    rank: AXIOM_RANKS.get(name) ?? MISSING_AXIOM_RANK,
  };
  if (args.length === 0 && formula !== undefined && !formula.includes("(let")) {
    const pre = preResolveStaticFormula(formula);
    entry.resolvedFormula = pre.resolved;
    entry.boundNames = pre.boundNames;
  }
  return entry;
};

export const getAxiomKey = (entry: Axiom) => entry.key;

export const compareAxioms = (left: Axiom, right: Axiom) =>
  left.rank - right.rank || compareValues(left.args, right.args);
