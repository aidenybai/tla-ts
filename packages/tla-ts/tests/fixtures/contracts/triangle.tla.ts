import * as subject from "./triangle";
import { TLA } from "tla";

interface Locals {
  readonly total: number;
  readonly index: number;
}

TLA.loopInvariant(
  subject.triangle,
  (_args, _pre, _post, locals: Locals) => 2 * locals.total === locals.index * (locals.index - 1),
);

export const Triangle = TLA.contract(
  subject.triangle,
  ([size], _pre, _post, exit) => !(size >= 0) || (exit.ok && 2 * exit.value === size * (size + 1)),
);
