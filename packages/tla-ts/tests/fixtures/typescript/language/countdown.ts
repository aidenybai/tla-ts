import { TLA } from "tla";

let left = 3;
let turns = 0;

export const step = () => {
  if (left > 0) left -= 1;
};

export const turn = () => {
  turns += 1;
};

TLA.fair(step);
TLA.constraint(() => turns < 2);
TLA.view(() => left);
TLA.invariant(() => left >= 0);
TLA.always((before: { left: number }) => before.left - left <= 1);
TLA.eventually(() => left === 0);
TLA.eventually(TLA.always(() => left === 0));
TLA.leadsTo(
  () => left === 2,
  () => left === 1,
);
