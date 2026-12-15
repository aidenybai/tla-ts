import { TlaConfigError } from "../../tla-ts/src/errors";

export interface PerformanceStudy {
  name: string;
  project: string;
  slug: string;
  file: string;
  line: number;
  title: string;
  summary: string;
  workload: string;
  calculation: string;
  unit: string;
  example: string;
  controls?: string;
  probes: [expression: string, replacement: string, file?: string][];
  action: string;
  setup: [original: string, proposed: string];
  step: [original: string, proposed: string];
  original: string;
  proposed: string;
  minimum: number;
  samples: [original: number, proposed: number][];
  fix: string;
  patch: string;
}

export const INPUT_SIZES = [4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 32, 48, 64];

export const getWorkConfig = (study: PerformanceStudy, version: "original" | "proposed"): string =>
  `CONSTANT UsePatch = ${version === "original" ? "FALSE" : "TRUE"}
INIT Init
NEXT ${study.action}
INVARIANT CountsMatch WithinBudget
CHECK_DEADLOCK FALSE`;

export const getWorkModel = (study: PerformanceStudy): string => {
  if (study.samples.length !== INPUT_SIZES.length)
    throw new TlaConfigError(`Incomplete measurements for ${study.slug}`);
  const readings = study.samples.map(
    (sample, index) => `<<${INPUT_SIZES[index]}, ${sample[0]}, ${sample[1]}>>`,
  );
  return String.raw`---- MODULE Work ----
EXTENDS Integers
CONSTANT UsePatch
VARIABLES size, item, original, proposed

\* ${study.title}
\* Count ${study.unit}.

Original(n) == ${study.original}
Proposed(n) == ${study.proposed}

THEOREM LessWork ==
    \A n \in Nat : n >= ${study.minimum} => Proposed(n) < Original(n)
    BY DEF Original, Proposed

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
${getWorkConfig(study, "original")}
====`;
};
