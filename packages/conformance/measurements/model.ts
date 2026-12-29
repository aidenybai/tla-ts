import { TlaConfigError } from "../../tla-ts/src/errors";
import { CORRECTNESS_STUDIES } from "./correctness";
import { PERFORMANCE_STUDIES } from "./performance";

interface Study {
  name: string;
  project: string;
  /** GitHub username of the person who found the bug. aidenybai found every study without one. */
  finder?: string;
  slug: string;
  file: string;
  line: number;
  title: string;
  summary: string;
  workload: string;
  calculation: string;
  unit: string;
  example: string;
  controls: string;
  action: string;
  samples: [original: number, proposed: number][];
  fix: string;
  patch: string;
}

export interface PerformanceStudy extends Study {
  kind: "performance";
  probes: [expression: string, replacement: string, file?: string][];
  setup: [original: string, proposed: string];
  step: [original: string, proposed: string];
  original: string;
  proposed: string;
  minimum: number;
}

export interface CorrectnessStudy extends Study {
  kind: "correctness";
  expected: string;
}

export type MeasuredStudy = PerformanceStudy | CorrectnessStudy;

export const MEASURED_STUDIES: MeasuredStudy[] = [...PERFORMANCE_STUDIES, ...CORRECTNESS_STUDIES];

export const INPUTS = {
  performance: [4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 32, 48, 64],
  correctness: [1, 2, 3, 4, 5, 6, 7, 8],
};

export const getStudyConfig = (study: MeasuredStudy, version: "original" | "proposed"): string =>
  `CONSTANT UsePatch = ${version === "original" ? "FALSE" : "TRUE"}
INIT Init
NEXT ${study.action}
INVARIANT ${study.kind === "performance" ? "CountsMatch WithinBudget" : "ResultMatches"}
CHECK_DEADLOCK FALSE`;

const STEP_LIMIT = String.raw`\* Limits Z3 by its own steps, so a slow machine doesn't change the result.
StepLimit == TRUE (*{ by (prover:"smt3"; timeout:"r1") }*)`;

export const getStudyModel = (study: MeasuredStudy): string => {
  if (study.samples.length !== INPUTS[study.kind].length)
    throw new TlaConfigError(`Incomplete measurements for ${study.slug}`);
  if (study.kind === "correctness")
    return String.raw`---- MODULE Result ----
EXTENDS Integers
CONSTANT UsePatch
VARIABLES input, actual, expected

\* ${study.title}
\* Each position holds the result of run(n) for that input.
Original == <<${study.samples.map((sample) => sample[0]).join(", ")}>>
Proposed == <<${study.samples.map((sample) => sample[1]).join(", ")}>>
Expected(n) == ${study.expected}

${STEP_LIMIT}

THEOREM Correct ==
    \A n \in 1..${study.samples.length} : Proposed[n] = Expected(n)
    BY StepLimit DEF Proposed, Expected

Init ==
    /\ input = 0
    /\ actual = 0
    /\ expected = 0

${study.action} ==
    /\ input = 0
    /\ input' \in 1..${study.samples.length}
    /\ actual' = (IF UsePatch THEN Proposed[input'] ELSE Original[input'])
    /\ expected' = Expected(input')

ResultMatches == input > 0 => actual = expected
====

---- CONFIG Result ----
${getStudyConfig(study, "original")}
====`;
  const readings = study.samples.map(
    (sample, index) => `<<${INPUTS.performance[index]}, ${sample[0]}, ${sample[1]}>>`,
  );
  return String.raw`---- MODULE Work ----
EXTENDS Integers
CONSTANT UsePatch
VARIABLES size, item, original, proposed

\* ${study.title}
\* Count ${study.unit}.

Original(n) == ${study.original}
Proposed(n) == ${study.proposed}

${STEP_LIMIT}

THEOREM LessWork ==
    \A n \in Nat : n >= ${study.minimum} => Proposed(n) < Original(n)
    BY StepLimit DEF Original, Proposed

\* Each row gives the input size, original count and proposed count.
Readings == {
    ${readings.join(",\n    ")}
}

Init ==
    /\ size \in {r[1] : r \in Readings}
    /\ item = 0
    /\ original = ${study.setup[0]}
    /\ proposed = ${study.setup[1]}

PerItem(n, i) == <<${study.step[0]}, ${study.step[1]}>>

${study.action} ==
    /\ item < size
    /\ item' = item + 1
    /\ original' = original + PerItem(size, item')[1]
    /\ proposed' = proposed + PerItem(size, item')[2]
    /\ UNCHANGED size

CountsMatch ==
    item = size =>
        /\ <<size, original, proposed>> \in Readings
        /\ original = Original(size)
        /\ proposed = Proposed(size)

WithinBudget ==
    item = size =>
        (IF UsePatch THEN proposed ELSE original) <= Proposed(size)
====

---- CONFIG Work ----
${getStudyConfig(study, "original")}
====`;
};
