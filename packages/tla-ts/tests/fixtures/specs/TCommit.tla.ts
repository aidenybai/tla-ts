import { TLA } from "tla";

type ResourceState = "working" | "prepared" | "committed" | "aborted";

export declare const RM: TLA.Set<string>;

export interface State {
  rmState: TLA.Function<string, ResourceState>;
}

export const TCTypeOK = (s: State) =>
  TLA.isIn(s.rmState, TLA.Fn(RM, TLA.Set("working", "prepared", "committed", "aborted")));

export const TCInit = (s: State) =>
  TLA.eq(
    s.rmState,
    TLA.mapsTo(RM, () => "working"),
  );

const canCommit = (s: State) =>
  TLA.forall(RM, (rm) => s.rmState[rm] === "prepared" || s.rmState[rm] === "committed");

const notCommitted = (s: State) => TLA.forall(RM, (rm) => s.rmState[rm] !== "committed");

const Prepare = (pre: State, post: State, rm: string) =>
  pre.rmState[rm] === "working" && TLA.eq(post.rmState, TLA.except(pre.rmState, rm, "prepared"));

const Decide = (pre: State, post: State, rm: string) =>
  (pre.rmState[rm] === "prepared" &&
    canCommit(pre) &&
    TLA.eq(post.rmState, TLA.except(pre.rmState, rm, "committed"))) ||
  (TLA.isIn(pre.rmState[rm], TLA.Set("working", "prepared")) &&
    notCommitted(pre) &&
    TLA.eq(post.rmState, TLA.except(pre.rmState, rm, "aborted")));

export const TCNext = (pre: State, post: State) =>
  TLA.exists(RM, (rm) => Prepare(pre, post, rm) || Decide(pre, post, rm));

export const TCSpec = (s: State) => TCInit(s) && TLA.always(TCNext);

export const TCConsistent = (s: State) =>
  TLA.forall(RM, (rm1, rm2) => !(s.rmState[rm1] === "aborted" && s.rmState[rm2] === "committed"));

TLA.theorem(
  (s: State) => !TCSpec(s) || TLA.always((later: State) => TCTypeOK(later) && TCConsistent(later)),
);
