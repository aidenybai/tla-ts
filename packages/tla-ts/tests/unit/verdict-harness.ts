import { prove } from "../../src";
import { getProgramProof } from "../../src/typescript/program-proof";

export const IDENTITY_REFUSAL = "a comparison by identity of an object that the state holds";

export const getVerdict = async (source: string, timeLimitMs?: number) => {
  try {
    const proof = await getProgramProof({ source, fileName: "spec.ts" });
    const result = await prove({
      source: proof.source,
      cache: false,
      ...(timeLimitMs === undefined ? {} : { backends: [{ name: "z3", timeLimitMs }] }),
    });
    const statuses = new Set(result.obligations.map((obligation) => obligation.status));
    if (statuses.has("unsupported")) throw new Error("a prover can't read an obligation");
    return statuses.has("failed") ? "not proved" : "proved";
  } catch (error) {
    if (error instanceof Error && error.message.includes(IDENTITY_REFUSAL)) return IDENTITY_REFUSAL;
    throw error;
  }
};
