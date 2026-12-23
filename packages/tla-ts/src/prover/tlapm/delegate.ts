import { availableParallelism } from "node:os";
import { join } from "node:path";
import { TlaMissingBackendError, TlaProverError } from "../../errors";
import { formatLocus, type PrintedObligation } from "../../obligations";
import { TLAPS_WEBSITE } from "../backends";
import { findTlapm } from "../find-solvers";
import { makeProofObligation, type ProofObligation } from "../prove";
import { openWorkspace, runPipeline } from "../run-process";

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
  failure: string | undefined,
): ProofObligation => {
  const proved = messages.find((message) => message.get("status") === "proved");
  if (proved !== undefined)
    return makeProofObligation(obligation, {
      status: "proved" as const,
      prover: proved.get("prover") ?? "tlapm",
    });
  if (messages.some((message) => message.get("status") === "trivial"))
    return makeProofObligation(obligation, { status: "trivial" as const });
  const failed = messages.filter((message) => message.get("status") === "failed");
  return makeProofObligation(obligation, {
    status: "failed" as const,
    reason:
      failed.length === 0
        ? `tlapm ${failure ?? "stopped"} before it finished this obligation`
        : failed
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
  const workspace = openWorkspace(request.signal);
  try {
    for (const [name, source] of request.modules) workspace.writeFile(`${name}.tla`, source);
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
            join(workspace.directory, ".tlacache"),
            "-I",
            workspace.directory,
            join(workspace.directory, `${request.rootName}.tla`),
          ],
        },
      ],
      { signal: workspace.signal },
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
      return getResult(obligation, found, result.failure);
    });
  } finally {
    workspace.close();
  }
};
