interface SolverAnswer {
  title: string;
  script: string;
  reason: string;
}

export const ANSWERS_WITHOUT_PROOF: SolverAnswer[] = [
  {
    title: "an error before unsat",
    script: `echo '(error "line 2 column 12: unknown constant")'; echo unsat; echo '(:rlimit 1)'`,
    reason: "Z3 stopped before the end of its answer",
  },
  {
    title: "a failed exit after a whole answer",
    script: "echo unsat; echo '(:rlimit 1)'; exit 1",
    reason: "Z3 exited with code 1",
  },
  {
    title: "an option that an old Z3 doesn't know",
    script: `echo '(error "unknown parameter")'; echo unsat; echo '(:rlimit 1)'; exit 1`,
    reason: 'Z3 exited with code 1: (error "unknown parameter")',
  },
  {
    title: "a signal after a whole answer",
    script: "echo unsat; echo '(:rlimit 1)'; kill -9 $$",
    reason: "Z3 was killed by SIGKILL",
  },
  {
    title: "an answer cut off inside its first word",
    script: "printf uns",
    reason: "Z3 stopped before the end of its answer",
  },
  {
    title: "an answer cut off after its first line",
    script: "echo unsat",
    reason: "Z3 stopped before the end of its answer",
  },
  {
    title: "an answer cut off inside its last line",
    script: "echo unsat; printf '(:rlimit 1'",
    reason: "Z3 stopped before the end of its answer",
  },
  {
    title: "text after a whole answer",
    script: "echo unsat; echo '(:rlimit 1)'; echo sat",
    reason: "Z3 wrote more than its answer",
  },
  {
    title: "text on the line of unsat",
    script: "echo 'unsat core'; echo '(:rlimit 1)'",
    reason: "Z3 stopped before the end of its answer",
  },
  {
    title: "no answer",
    script: "exit 0",
    reason: "Z3 stopped before the end of its answer",
  },
];
