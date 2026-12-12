import {
  createVitestPropTest,
  type AdapterTestOptions,
  type RunnablePropertyInput,
} from "@anomaly/tear/pbt/vitest";
import { it } from "vite-plus/test";

type PropertyArguments =
  | [prop: RunnablePropertyInput]
  | [options: AdapterTestOptions, prop: RunnablePropertyInput];

const SEEDS = [
  68413358564893180n,
  21465249823241281n,
  49581193107388091n,
  7403307045039314n,
  63885276948194626n,
];

const propTest = createVitestPropTest(it);

export const testProperty = (name: string, ...rest: PropertyArguments) => {
  const options = rest.length === 1 ? {} : rest[0];
  const prop = rest.length === 1 ? rest[0] : rest[1];
  for (const seed of SEEDS) propTest(`${name} (seed ${seed})`, { ...options, seed }, prop);
};
