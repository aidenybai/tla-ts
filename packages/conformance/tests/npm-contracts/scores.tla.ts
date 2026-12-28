import { getTotal, type Name, readNested, score, swap } from "./scores";
import { TLA } from "tla";

interface State {
  scores: Record<Name, number>;
}

export const Init = (state: State) => state.scores.ada === 0 && state.scores.bob === 0;

export const Score = TLA.contract(score, ([name, points], pre: State, post: State) =>
  points > 0
    ? TLA.eq(post.scores, { ...pre.scores, [name]: pre.scores[name] + points })
    : TLA.eq(post, pre),
);

export const Swap = TLA.contract(swap, (_args, pre: State, post: State) =>
  TLA.eq(post.scores, { ada: pre.scores.bob, bob: pre.scores.ada }),
);

export const GetTotal = TLA.contract(
  getTotal,
  (_args, pre: State, _post: State, exit) =>
    exit.ok && exit.value === pre.scores.ada + pre.scores.bob,
);

export const ReadNested = TLA.contract(
  readNested,
  ([size], _pre: State, _post: State, exit) => exit.ok && exit.value === size,
);

export const NonNegative = (state: State) => state.scores.ada >= 0 && state.scores.bob >= 0;
