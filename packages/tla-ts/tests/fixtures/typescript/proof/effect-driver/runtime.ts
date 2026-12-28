import { type Effect, isSuccess } from "./effect.ts";

export let started = 0;
export let errors: Set<number> = new Set();

// Runs one effect, and passes its value to the continuation when it succeeds.
export const runEffect = (effect: Effect, onSuccess: (value: number) => void) => {
  started += 1;
  if (!isSuccess(effect)) {
    errors.add(effect.value);
    return;
  }
  onSuccess(effect.value);
};
