/** Starts the tags that desugar writes for the frame, the model and the prover to read. */
export const LOWERED_TAG_PREFIX = "tla$";

/** Starts the names of the helpers that desugar adds to a program. */
export const HELPER_PREFIX = "$tla";

/** The helper that replaces a method with one that checks its contract on each call. */
export const MONITOR_NAME = "$tlaMonitor";

/** The parameter that a lowered contract and a lowered loop invariant take the call in. */
export const CALL_NAME = "$tlaCall";

/** The helper that calls a function with each value of the sets that a TLA.forall lists. */
export const FORALL_NAME = "$tlaForall";

/** The helper whose argument the checker prints as a note. */
export const NOTE_NAME = "$tlaNote";

/** The helper that tells the checker that a call met what a law or a contract assumes. */
export const MET_NAME = "$tlaMet";

export const listMet = (texts: readonly string[]) => [
  ...new Set(
    texts.flatMap((text) => Array.from(text.matchAll(/\$tlaMet\("([^"]+)"/g), (match) => match[1])),
  ),
];

export const getUnmetLaws = (assuming: readonly string[], metLaws: ReadonlySet<string>) =>
  assuming
    .filter((law) => !metLaws.has(law))
    .map((law) => {
      const name = law.slice(law.indexOf(":") + 1);
      return {
        name,
        text: `No call that tla-ts makes meets what ${name} assumes, so a check of it says nothing`,
      };
    });

/** The module whose functions the helpers of a lowered program call. */
export const STATE_MODULE = "tla-ts:state";
