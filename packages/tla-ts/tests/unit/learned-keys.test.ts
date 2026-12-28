import { expect, it } from "vite-plus/test";
import { TlaEvalSourceError } from "../../src/errors";
import { natives } from "../../src/js-tla-native";
import { createRecord, createSet, type Value } from "../../src/values";

it("learns a string without a value that holds the run that asks for it", () => {
  const lazy: Value = {
    kind: "LazyFunction",
    domain: createSet([1, 2]),
    apply: (index) => index,
    isApplicationObserved: false,
  };
  const learn = natives
    .getOverrides("ProgramCode", () => false, [], undefined)
    ?.find((operator) => operator.name === "LearnEval");
  const getKey = () => {
    try {
      return learn?.evaluate([createRecord([["source", lazy]]), "eval"], undefined);
    } catch (error) {
      return error instanceof TlaEvalSourceError ? error.key : undefined;
    }
  };
  expect(getKey()).toMatchObject({ range: [{ kind: "Function", range: [1, 2] }] });
});
