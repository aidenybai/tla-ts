import { TLA } from "tla";

export declare const N: number;

export const NAssumption = TLA.assume(TLA.isIn(N, TLA.difference(TLA.Nat, TLA.Set(0))));

export const Node = TLA.range(0, N - 1);

export interface State {
  active: TLA.Function<number, boolean>;
  terminationDetected: boolean;
}

export const TypeOK = (s: State) =>
  TLA.isIn(s.active, TLA.Fn(Node, TLA.BOOLEAN)) && TLA.isIn(s.terminationDetected, TLA.BOOLEAN);

export const terminated = (s: State) => TLA.forall(Node, (n) => !s.active[n]);

export const Init = (s: State) =>
  TLA.isIn(s.active, TLA.Fn(Node, TLA.BOOLEAN)) &&
  TLA.isIn(s.terminationDetected, TLA.Set(false, terminated(s)));

const Terminate = (pre: State, post: State, i: number) =>
  pre.active[i] &&
  TLA.eq(post.active, TLA.except(pre.active, i, false)) &&
  TLA.isIn(post.terminationDetected, TLA.Set(pre.terminationDetected, terminated(post)));

const Wakeup = (pre: State, post: State, i: number, j: number) =>
  pre.active[i] && TLA.eq(post, { ...pre, active: TLA.except(pre.active, j, true) });

export const DetectTermination = (pre: State, post: State) =>
  terminated(pre) && TLA.eq(post, { ...pre, terminationDetected: true });

export const Next = (pre: State, post: State) =>
  TLA.exists(Node, (i) => Terminate(pre, post, i)) ||
  TLA.exists(Node, (i, j) => Wakeup(pre, post, i, j)) ||
  DetectTermination(pre, post);

export const vars = (s: State) => [s.active, s.terminationDetected];

export const Fair = () => TLA.WF(DetectTermination, vars);

export const Spec = (s: State) => Init(s) && TLA.always(Next, vars) && Fair();

export const TDCorrect = (s: State) => !s.terminationDetected || terminated(s);

export const Quiescence = () => TLA.always((s: State) => !terminated(s) || TLA.always(terminated));

export const Liveness = () => TLA.leadsTo(terminated, (s: State) => s.terminationDetected);
