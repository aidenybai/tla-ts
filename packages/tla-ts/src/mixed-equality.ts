import { defineOperator } from "./builtins";
import { TlaEvaluationError } from "./errors";
import { getCheckedFingerprint } from "./tlc/tlcext-operators";
import { isEqualLikeTlc } from "./values";

export const MIXED_EQUAL = "TlaTsEqual";
export const MIXED_MODULE = "TlaTsMixed";
export const MIXED_SOURCE = `---- MODULE ${MIXED_MODULE} ----
${MIXED_EQUAL}(left, right) == left = right
====
`;

// TLC raises an error when it compares a number with a string, and JavaScript can throw either. Equal values have equal fingerprints.
export const MIXED_EQUAL_OPERATOR = defineOperator(MIXED_EQUAL, 2, (args) => {
  try {
    return isEqualLikeTlc(args[0], args[1]);
  } catch (error) {
    if (
      error instanceof TlaEvaluationError &&
      getCheckedFingerprint(args[0]) !== getCheckedFingerprint(args[1])
    ) {
      return false;
    }
    throw error;
  }
});
