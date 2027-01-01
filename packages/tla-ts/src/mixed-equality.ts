import { defineOperator } from "./builtins";
import { TlaEvaluationError } from "./errors";
import { getTlcFingerprint } from "./tlc/fingerprint";
import { getFingerprintError, normalizeDeeply, type Value, isEqualLikeTlc } from "./values";

export const MIXED_EQUAL = "TlaTsEqual";

const getFingerprint = (value: Value) => {
  normalizeDeeply(value);
  const error = getFingerprintError(value);
  if (error) throw error;
  return getTlcFingerprint([value]);
};

// TLC raises an error when it compares a number with a string, and JavaScript can throw either. Equal values have equal fingerprints.
export const MIXED_EQUAL_OPERATOR = defineOperator(MIXED_EQUAL, 2, (args) => {
  try {
    return isEqualLikeTlc(args[0], args[1]);
  } catch (error) {
    if (
      error instanceof TlaEvaluationError &&
      getFingerprint(args[0]) !== getFingerprint(args[1])
    ) {
      return false;
    }
    throw error;
  }
});
