import {
  findSmtSolver,
  getMissingMessage,
  SOLVERS,
  type SolverLookup,
  type SolverLookups,
} from "../prover/backends";
import { TLAPM_VERSION } from "../prover/prove";

const TITLE = "-------------------- tlapm configuration --------------------";

interface TlapmConfig {
  solvers: SolverLookups;
  smtCommand: string | undefined;
  workers: number;
  isFlattened: boolean;
}

const formatLookup = (title: string, lookup: SolverLookup) =>
  lookup.kind === "missing"
    ? getMissingMessage(lookup.solver)
    : `${title} == ${JSON.stringify(lookup.paths.join(" | "))}`;

export const formatTlapmConfig = (config: TlapmConfig) =>
  [
    TITLE,
    `version == ${JSON.stringify(TLAPM_VERSION)}`,
    `max_threads == ${config.workers}`,
    ...Object.values(config.solvers).map((lookup) =>
      formatLookup(SOLVERS[lookup.solver].title, lookup),
    ),
    config.smtCommand === undefined
      ? formatLookup("SMT", findSmtSolver(config.solvers))
      : `SMT == ${JSON.stringify(config.smtCommand)}`,
    `flatten_obligations == ${config.isFlattened ? "TRUE" : "FALSE"}`,
    "normalize == TRUE",
    "=".repeat(TITLE.length),
  ].join("\n");
