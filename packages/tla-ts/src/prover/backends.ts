import type { ProcessEnding } from "./run-process";

/** The provers tla-ts can run, under the names tlapm gives them. "smt" is the first installed SMT solver, "spass" is SPASS, "tptp" is E and "zipper" is Zipperposition. */
export type Backend = "smt" | Solver;

const SOLVER_NAMES = [
  "z3",
  "cvc5",
  "verit",
  "yices",
  "zenon",
  "isabelle",
  "ls4",
  "spass",
  "tptp",
  "zipper",
] as const;

export type Solver = (typeof SOLVER_NAMES)[number];

export type Verdict = "unsat" | "sat" | "unknown";

export interface Decision {
  verdict: Verdict;
  output: string;
  errorOutput: string;
  failure?: string;
  ending: ProcessEnding;
  timeUsedMs: number;
}

interface SolverCommand {
  executable: string;
  getArguments: (path: string, executablePath: string) => string[];
  getEnvironment?: (executablePath: string) => Record<string, string>;
}

interface SolverSpec {
  title: string;
  website?: string;
  commands: readonly SolverCommand[];
  sessionArguments?: readonly string[];
}

const Z3_ARGUMENTS = ["-smt2", "-v:0", "AUTO_CONFIG=false", "smt.MBQI=true"];

const CVC5_ARGUMENTS = ["--lang", "smt2"];

const ISABELLE_HEAPS = ["Pure", "TLA+", "Options"];

const getIsabelleHome = (polyPath: string) => polyPath.replace(/\/poly\/poly$/, "");

// The commands of tlapm's src/params.ml, which runs a list of them as a pipeline.
export const SOLVERS: Record<Solver, SolverSpec> = {
  z3: {
    title: "Z3",
    website: "https://github.com/Z3Prover/z3/releases",
    commands: [{ executable: "z3", getArguments: (path) => [...Z3_ARGUMENTS, path] }],
    sessionArguments: [...Z3_ARGUMENTS, "-in"],
  },
  cvc5: {
    title: "cvc5",
    website: "https://github.com/cvc5/cvc5/releases",
    commands: [{ executable: "cvc5", getArguments: (path) => [...CVC5_ARGUMENTS, path] }],
    sessionArguments: CVC5_ARGUMENTS,
  },
  verit: {
    title: "veriT",
    website: "https://www.verit-solver.org",
    commands: [
      {
        executable: "veriT",
        getArguments: (path) => [
          "--input=smtlib2",
          "--disable-ackermann",
          "--disable-banner",
          "--disable-print-success",
          path,
        ],
      },
    ],
  },
  yices: {
    title: "Yices",
    website: "https://github.com/SRI-CSL/yices2/releases",
    // Deviation from tlapm: it runs yices -tc, an option Yices 2 rejects.
    commands: [{ executable: "yices-smt2", getArguments: (path) => [path] }],
  },
  zenon: {
    title: "Zenon",
    commands: [
      {
        executable: "zenon",
        getArguments: (path) => ["-p0", "-x", "tla", "-oisar", "-max-time", "1d", path],
      },
    ],
  },
  isabelle: {
    title: "Isabelle/TLA+",
    commands: [
      {
        executable: "Isabelle-install/poly/poly",
        getArguments: (path, polyPath) => [
          "--eval",
          `PolyML.SaveState.loadHierarchy ${JSON.stringify(ISABELLE_HEAPS.map((heap) => `${getIsabelleHome(polyPath)}/heaps/${heap}`))}`,
          "--eval",
          `(use_thy ${JSON.stringify(path.replace(/\.thy$/, ""))}; writeln "((TLAPS SUCCESS))")`,
        ],
        getEnvironment: (polyPath) => ({
          ISABELLE_HOME: getIsabelleHome(polyPath),
          ML_HOME: `${getIsabelleHome(polyPath)}/poly`,
        }),
      },
    ],
  },
  ls4: {
    title: "LS4",
    commands: [
      { executable: "ptl_to_trp", getArguments: (path) => ["-i", path] },
      { executable: "ls4", getArguments: () => [] },
    ],
  },
  spass: {
    title: "SPASS",
    website: "https://www.spass-prover.org",
    commands: [
      {
        executable: "SPASS",
        getArguments: (path) => [
          "-Auto",
          "-TPTP",
          "-PGiven=0",
          "-PProblem=0",
          "-PStatistic=0",
          path,
        ],
      },
    ],
  },
  tptp: {
    title: "E",
    website: "https://www.eprover.org",
    commands: [
      {
        executable: "eprover",
        getArguments: (path) => ["--auto", "--tstp-format", "--silent", path],
      },
    ],
  },
  zipper: {
    title: "Zipperposition",
    website: "https://github.com/sneeuwballen/zipperposition/releases",
    commands: [{ executable: "zipperposition", getArguments: (path) => [path] }],
  },
};

export const TLAPS_WEBSITE = "https://github.com/tlaplus/tlapm/releases";

export const getMissingMessage = (backend: Backend) => {
  if (backend === "smt")
    return `No SMT solver is installed. Get Z3 from ${SOLVERS.z3.website} and put it on the PATH.`;
  const solver = SOLVERS[backend];
  return solver.website === undefined
    ? `${solver.title} is not installed. It comes with TLAPS: get TLAPS from ${TLAPS_WEBSITE} and put tlapm on the PATH.`
    : `${solver.title} is not installed. Get it from ${solver.website} and put it on the PATH.`;
};

export interface InstalledSolver {
  kind: "installed";
  solver: Solver;
  paths: readonly string[];
}

interface MissingSolver {
  kind: "missing";
  solver: Solver;
  executable: string;
  searchPath: string;
}

export type SolverLookup = InstalledSolver | MissingSolver;

export type SolverLookups = Record<Solver, SolverLookup>;

const SMT_SOLVERS: readonly Solver[] = ["z3", "cvc5", "verit", "yices"];

// Deviation from tlapm: its SMT backend is always Z3, even where only another SMT solver is installed.
export const findSmtSolver = (lookups: SolverLookups): SolverLookup =>
  SMT_SOLVERS.map((solver) => lookups[solver]).find((lookup) => lookup.kind === "installed") ??
  lookups.z3;

export const BACKENDS: readonly Backend[] = ["smt", ...SOLVER_NAMES];

export const isBackend = (prover: string): prover is Backend =>
  BACKENDS.some((backend) => backend === prover);

const PROOF_MARKERS: Partial<Record<Backend, RegExp>> = {
  // Deviation from Zenon: its rule not_subseteq_cap drops one of the two sets, which proves false theorems.
  zenon: /^\(\* PROOF-FOUND \*\)(?![^]*zenon_not_subseteq_cap)[^]*^\(\* END-PROOF \*\)$/m,
  isabelle: /^\(\(TLAPS SUCCESS\)\)/m,
  ls4: /^UNSAT\b/m,
};

// Deviation from tlapm: E and Zipperposition have their own status for axioms that contradict each other.
const SMT_PROOF_MARKER =
  /^unsat\s*$|SPASS beiseite: Proof found|SZS status (?:Theorem|ContradictoryAxioms)/m;

export const getVerdict = (backend: Backend, output: string): Verdict =>
  (PROOF_MARKERS[backend] ?? SMT_PROOF_MARKER).test(output)
    ? "unsat"
    : /^sat/im.test(output)
      ? "sat"
      : "unknown";
