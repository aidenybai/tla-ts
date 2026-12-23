import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { TlaMissingBackendError, TlaProverError } from "../../errors";
import { fileSystem } from "../../file-system";
import { formatLocus, type PrintedObligation } from "../../obligations";
import { TLAPS_WEBSITE } from "../backends";
import { findTlapm } from "../find-solvers";
import { makeProofObligation, type ProofObligation } from "../prove";
import { runPipeline } from "../run-process";

interface TlapmRequest {
  obligations: readonly PrintedObligation[];
  modules: ReadonlyMap<string, string>;
  rootName: string;
  workers?: number;
  signal?: AbortSignal;
}

type ToolboxMessage = ReadonlyMap<string, string>;

const readMessages = (text: string): ToolboxMessage[] =>
  text
    .split("@!!BEGIN\n")
    .slice(1)
    .map(
      (message) =>
        new Map(
          message
            .slice(0, message.indexOf("@!!END"))
            .split(/^@!!/m)
            .slice(1)
            .map((field) => {
              const colon = field.indexOf(":");
              return [field.slice(0, colon), field.slice(colon + 1).trimEnd()];
            }),
        ),
    );

const getResult = (
  obligation: PrintedObligation,
  messages: readonly ToolboxMessage[],
): ProofObligation => {
  const proved = messages.find((message) => message.get("status") === "proved");
  if (proved !== undefined)
    return makeProofObligation(obligation, {
      status: "proved" as const,
      prover: proved.get("prover") ?? "tlapm",
    });
  if (messages.some((message) => message.get("status") === "trivial"))
    return makeProofObligation(obligation, { status: "trivial" as const });
  return makeProofObligation(obligation, {
    status: "failed" as const,
    reason: messages
      .filter((message) => message.get("status") === "failed")
      .map((message) => `${message.get("prover")} failed: ${message.get("reason")}`)
      .join(", "),
  });
};

export const proveWithTlapm = async (request: TlapmRequest) => {
  const tlapm = findTlapm(process.env);
  if (tlapm === undefined)
    throw new TlaMissingBackendError(
      `tlapm is not installed. Get TLAPS from ${TLAPS_WEBSITE} and put tlapm on the PATH.`,
    );
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-"));
  try {
    for (const [name, source] of request.modules)
      fileSystem.writeFileSync(join(directory, `${name}.tla`), source);
    const result = await runPipeline(
      [
        {
          path: tlapm,
          args: [
            "--toolbox",
            "0",
            "0",
            "--threads",
            String(request.workers ?? availableParallelism()),
            "--cache-dir",
            join(directory, ".tlacache"),
            "-I",
            directory,
            join(directory, `${request.rootName}.tla`),
          ],
        },
      ],
      { isGroupKilled: true, signal: request.signal },
    );
    const messages = Map.groupBy(readMessages(result.errorOutput), (message) =>
      [message.get("id"), message.get("loc")].join(" "),
    );
    return request.obligations.map((obligation) => {
      const found = messages.get([obligation.id, formatLocus(obligation.locus)].join(" "));
      if (found === undefined)
        throw new TlaProverError(
          `tlapm has no obligation ${obligation.id} at ${formatLocus(obligation.locus)}: ${result.errorOutput.trim() || result.output.trim()}`,
        );
      return getResult(obligation, found);
    });
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
};
