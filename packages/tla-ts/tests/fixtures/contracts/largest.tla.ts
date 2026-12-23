import * as subject from "./largest";
import { domain, exists, forall, implies, loopInvariant, prove, requires, returns } from "tla-ts";

export const Largest = (values: readonly number[]) =>
  requires(values.length > 0) &&
  returns(
    (best: number) =>
      forall(domain(values), (index) => values[index] <= best) &&
      exists(domain(values), (index) => values[index] === best),
  );

export const Scan = (values: readonly number[], best: number, index: number) =>
  loopInvariant(
    index >= 1 &&
      index <= values.length &&
      forall(domain(values), (seen) => implies(seen < index, values[seen] <= best)) &&
      exists(domain(values), (seen) => values[seen] === best),
    values.length - index,
  );

prove(subject, { actions: { largest: Largest }, loops: { largest: [Scan] } });
