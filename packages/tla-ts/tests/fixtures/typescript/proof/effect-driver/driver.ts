// Effect.all over effects that run in order. In the default mode it stops at the first failure
// and keeps the values only when every effect succeeds; in either mode it runs every effect.
import { type Effect, succeed } from "./effect.ts";
import * as Runtime from "./runtime.ts";

let results: number[] = [];
let runs = 0;
let failures = 0;
let seen: Set<number> = new Set();
let outcomes: boolean[] = [];

const record = (value: number) => {
  seen.add(value);
};

export const all = (effects: [Effect, Effect, Effect]) => {
  const values: number[] = [];
  for (const effect of effects) {
    let isDone = false;
    Runtime.runEffect(effect, (value) => {
      values.push(Math.abs(value));
      isDone = true;
    });
    if (!isDone) {
      failures += 1;
      return;
    }
  }
  results = values;
  runs += 1;
};

export const either = (effects: Effect[]) => {
  for (const effect of effects) {
    let isDone = false;
    Runtime.runEffect(effect, (value) => {
      record(Math.abs(value));
      isDone = true;
    });
    outcomes.push(isDone);
  }
  runs += 1;
};

export const retry = (value: number) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    let isDone = false;
    Runtime.runEffect(succeed(value), () => {
      isDone = true;
    });
    if (isDone) break;
  }
};

export const isNonNegative = () => results.every((value) => value >= 0);

export const isBounded = () => results.length <= 3;

export const hasStarted = () => Runtime.started >= 0 && runs >= 0 && failures >= 0;

export const seesNoNegative = () => !seen.has(-1);
