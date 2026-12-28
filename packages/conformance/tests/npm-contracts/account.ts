import { produce } from "immer";

export let account = { earned: 0, visits: 0 };

export const earn = (size: number) => {
  if (size <= 0) return false;
  account = produce(account, (draft) => {
    draft.earned += size;
    draft.visits += 1;
  });
  return true;
};
