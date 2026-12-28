import { getJsTlaRuntime, type CompileOptions } from "../compile";
import { desugar } from "../contracts/desugar";
import { LOWERED_TAG_PREFIX } from "../contracts/lowered-tags";
import { TlaLinkError, TlaTypeScriptError, TlaUnsettledCheckError } from "../errors";
import { compileProofSpec, type ProofSpec } from "./proof";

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
  compileSpec: (program: CompileOptions) => ProofSpec,
  program: CompileOptions,
) => {
  try {
    return compileSpec(program);
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return error;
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

/** Writes a proof of a program's invariants over a translation of its TypeScript, or through JS.tla where the translation doesn't cover the program. Throws the translation's error where neither covers it. */
export const getProgramProof = async (written: CompileOptions): Promise<ProgramProof> => {
  const program = {
    ...written,
    source: desugar(written.source, written.fileName ?? "spec.ts", "prove"),
  };
  const isLowered = program.source !== written.source;
  if (isLowered && THEOREM_TAG.test(program.source)) {
    const { compileSymbolicProofSpec } = await import("./symbolic/proof");
    return { ...compileSymbolicProofSpec(program), modules: new Map(), isCompiled: false };
  }
  const translation = translate(compileProofSpec, program);
  if (!(translation instanceof TlaTypeScriptError))
    return { ...translation, modules: new Map(), isCompiled: false };
  const { compileSymbolicProofSpec } = await import("./symbolic/proof");
  const symbolic = translate(compileSymbolicProofSpec, program);
  if (!(symbolic instanceof TlaTypeScriptError))
    return { ...symbolic, modules: new Map(), isCompiled: false };
  if (symbolic instanceof TlaUnsettledCheckError) throw symbolic;
  const proof = isLowered ? undefined : await proveCompiled(program);
  if (proof === undefined) throw isLowered ? symbolic : translation;
  return { ...proof, isCompiled: true };
};
