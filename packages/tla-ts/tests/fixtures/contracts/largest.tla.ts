import * as subject from "./largest";
import { TLA } from "tla";

export const Largest = TLA.contract(
  subject.largest,
  ([values], _pre, _post, exit) =>
    !(values.length > 0) ||
    (exit.ok &&
      values.every((value) => value <= exit.value) &&
      values.some((value) => value === exit.value)),
);
