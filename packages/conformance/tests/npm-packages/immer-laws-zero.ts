import { produce } from "immer";
import { TLA } from "tla";

TLA.forall([-0, 0, 1], (next: number) => {
  const base = { left: 0 };
  const changed = produce(base, (draft) => {
    draft.left = next;
  });
  return (changed === base) === (next === 0);
});
