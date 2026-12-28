import {
  applyPatches,
  createDraft,
  current,
  enablePatches,
  finishDraft,
  isDraft,
  nothing,
  original,
  type Patch,
  produce,
  produceWithPatches,
} from "immer";

interface Account {
  readonly earned: number;
  readonly held: number;
  readonly spent: number;
}

enablePatches();

let account: Account = produce({ earned: 0, held: 0, spent: 0 }, () => {});

export const earn = (size: 1 | 2 | 3) => {
  if (account.earned >= 5) return;
  account = produce(account, (draft) => {
    draft.earned += size;
    draft.held += size;
  });
};

export const spend = (size: 1 | 2 | 3) => {
  account = produce(account, (draft) => {
    if (draft.held < size) return;
    draft.held -= size;
    draft.spent += size;
  });
};

const pay = () =>
  produceWithPatches(account, (draft) => {
    draft.held -= 1;
    draft.spent += 1;
  });

const isSame = (left: Account, right: Account) =>
  left.earned === right.earned && left.held === right.held && left.spent === right.spent;

export const isAccountKept = () =>
  account.held >= 0 && account.spent >= 0 && account.held + account.spent === account.earned;

export const isUnchangedShared = () =>
  produce(account, (draft) => {
    const held = draft.held;
    draft.held = held + 1;
    draft.held = held;
  }).held === account.held && produce(account, () => {}) === account;

export const isCopyMade = () => {
  const next = produce(account, (draft) => {
    draft.held += 1;
  });
  return (
    next !== account &&
    Object.isFrozen(next) &&
    next.held === account.held + 1 &&
    next.spent === account.spent
  );
};

export const isDraftRead = () => {
  let isRight = false;
  produce(account, (draft) => {
    draft.spent += 2;
    isRight =
      isDraft(draft) &&
      !isDraft(account) &&
      original(draft)?.spent === account.spent &&
      current(draft).spent === account.spent + 2;
  });
  return isRight;
};

export const isPatchApplied = () => {
  const [next, patches] = pay();
  return isSame(applyPatches(account, patches), next) && next.spent === account.spent + 1;
};

export const isPatchUndone = () => {
  const [next, , undo] = pay();
  return isSame(applyPatches(next, undo), account);
};

export const isPatchListed = () => {
  const patches: Patch[] = pay()[1];
  return (
    patches.map((patch) => `${patch.op} ${patch.path.join(".")}`).join() ===
      "replace held,replace spent" && patches[0].value === account.held - 1
  );
};

export const isDraftFinished = () => {
  const draft = createDraft(account);
  draft.held += account.spent;
  return finishDraft(draft).held === account.held + account.spent;
};

export const isReplaced = () =>
  produce(account, (draft) => ({ earned: 0, held: draft.spent, spent: draft.held })).held ===
    account.spent && produce<Account | undefined>(account, () => nothing) === undefined;
