import { getJsTlaRuntime, type CompileOptions } from "../compile";
import { desugar } from "../contracts/desugar";
import { LOWERED_TAG_PREFIX } from "../contracts/lowered-tags";
import {
  TlaEvaluationError,
  TlaExportedLawError,
  TlaLinkError,
  TlaTypeScriptError,
  TlaUnreadProgramError,
  TlaUnsettledCheckError,
} from "../errors";
import { INTEGER_ASSUMPTION } from "./proof-domains";
import { compileProofSpec, getUnmetMessage, type AssumingLaw, type ProofSpec } from "./proof";
import { createFileChecks, type FileChecks } from "./program";

export interface ProgramProof extends ProofSpec {
  /** The modules that only this proof extends, by name. */
  modules: ReadonlyMap<string, string>;
  /** Whether the proof is over the spec that compile() wrote, whose recursive operators stay opaque, instead of a translation of the TypeScript. */
  isCompiled: boolean;
}

const THEOREM_TAG = new RegExp(
  `@${LOWERED_TAG_PREFIX.replace("$", "\\$")}(?!(?:invariant|fair|strongFair)\\b)`,
);

const translate = (
  compileSpec: (program: CompileOptions, fileChecks: FileChecks) => ProofSpec,
  program: CompileOptions,
  fileChecks: FileChecks,
) => {
  try {
    return compileSpec(program, fileChecks);
  } catch (error) {
    if (error instanceof TlaTypeScriptError && !(error instanceof TlaUnreadProgramError)) {
      return error;
    }
    throw error;
  }
};

const proveCompiled = async (program: CompileOptions) => {
  const { getSpecProof } = await import("./spec/proof");
  const { compileJsTla } = await import("./spec/api");
  const runtime = await getJsTlaRuntime();
  try {
    const spec = compileJsTla(program, runtime, { isLoopNative: false });
    return await getSpecProof(spec, program);
  } catch (error) {
    if (error instanceof TlaTypeScriptError || error instanceof TlaLinkError) return undefined;
    throw error;
  }
};

const hasExample = async (law: AssumingLaw) => {
  const { check } = await import("../parallel");
  try {
    return (await check({ source: law.example, config: "" })).status === "success";
  } catch (error) {
    if (error instanceof TlaEvaluationError) return false;
    throw error;
  }
};

/** Throws where a prover shows that nothing meets what a law or a contract assumes. */
export const requireMetAssumptions = async (proof: ProgramProof, workers: number | undefined) => {
  for (const law of proof.assuming ?? []) {
    if (await hasExample(law)) continue;
    const { prove } = await import("../prover/prove");
    const result = await prove({ source: law.source, workers, cache: false });
    if (
      result.obligations.every(
        (obligation) => obligation.status === "proved" || obligation.status === "trivial",
      )
    ) {
      throw new TlaTypeScriptError(getUnmetMessage(law.name), law.node);
    }
  }
};

const findProof = async (
  written: CompileOptions,
  fileChecks: FileChecks,
): Promise<ProgramProof> => {
  const program = {
    ...written,
    source: desugar(written.source, written.fileName ?? "spec.ts", "prove"),
  };
  const isLowered = program.source !== written.source;
  if (isLowered && THEOREM_TAG.test(program.source)) {
    const { compileSymbolicProofSpec } = await import("./symbolic/proof");
    return {
      ...compileSymbolicProofSpec(program, fileChecks),
      modules: new Map(),
      isCompiled: false,
    };
  }
  const translation = translate(compileProofSpec, program, fileChecks);
  if (!(translation instanceof TlaTypeScriptError))
    return { ...translation, modules: new Map(), isCompiled: false };
  const { compileSymbolicProofSpec } = await import("./symbolic/proof");
  const symbolic = translate(compileSymbolicProofSpec, program, fileChecks);
  if (!(symbolic instanceof TlaTypeScriptError))
    return { ...symbolic, modules: new Map(), isCompiled: false };
  if (symbolic instanceof TlaUnsettledCheckError) throw symbolic;
  const hasLaw = isLowered || translation instanceof TlaExportedLawError;
  const proof = hasLaw ? undefined : await proveCompiled(program);
  if (proof === undefined) throw hasLaw ? symbolic : translation;
  return { ...proof, isCompiled: true };
};

const findCheckedProof = async (written: CompileOptions) => {
  const fileChecks = createFileChecks();
  try {
    return await findProof(written, fileChecks);
  } finally {
    fileChecks.run();
  }
};

/** Writes a proof of a program's invariants over a translation of its TypeScript, or through JS.tla where the translation doesn't cover the program. Throws the translation's error where neither covers it. */
export const getProgramProof = async (written: CompileOptions): Promise<ProgramProof> => {
  const proof = await findCheckedProof(written);
  return /\bInt\b/u.test(proof.source)
    ? { ...proof, assumptions: [INTEGER_ASSUMPTION, ...(proof.assumptions ?? [])] }
    : proof;
};
