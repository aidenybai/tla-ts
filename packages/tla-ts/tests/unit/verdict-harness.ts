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
    return result.obligations.every((obligation) =>
      ["proved", "trivial"].includes(obligation.status),
    )
      ? "proved"
      : "not proved";
  } catch (error) {
    if (error instanceof Error && error.message.includes(IDENTITY_REFUSAL)) return IDENTITY_REFUSAL;
    throw error;
  }
};
