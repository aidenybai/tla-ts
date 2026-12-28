import { TLA } from "tla";
import * as TD from "./SyncTerminationDetection.tla";
import { N } from "./SyncTerminationDetection.tla";

export const NAssumption = TLA.assume(TLA.isIn(N, TLA.difference(TLA.Nat, TLA.Set(0))));

interface State {
  active: TLA.Function<number, boolean>;
  color: TLA.Function<number, "white" | "black">;
  tpos: number;
  tcolor: "white" | "black";
}

const Node = TLA.range(0, N - 1);

const Color = TLA.Set("white", "black");

export const TypeOK = (s: State) =>
  TLA.isIn(s.active, TLA.Fn(Node, TLA.BOOLEAN)) &&
  TLA.isIn(s.color, TLA.Fn(Node, Color)) &&
  TLA.isIn(s.tpos, Node) &&
  TLA.isIn(s.tcolor, Color);

export const Init = (s: State) =>
  TLA.isIn(s.active, TLA.Fn(Node, TLA.BOOLEAN)) &&
  TLA.isIn(s.color, TLA.Fn(Node, Color)) &&
  TLA.isIn(s.tpos, Node) &&
  s.tcolor === "black";

const InitiateProbe = (pre: State, post: State) =>
  pre.tpos === 0 &&
  (pre.tcolor === "black" || pre.color[0] === "black") &&
  TLA.eq(post, {
    active: pre.active,
    color: TLA.except(pre.color, 0, "white"),
    tpos: N - 1,
    tcolor: "white",
  });

const PassToken = (pre: State, post: State, i: number) =>
  pre.tpos === i &&
  (!pre.active[i] || pre.color[i] === "black" || pre.tcolor === "black") &&
  TLA.eq(post, {
    active: pre.active,
    color: TLA.except(pre.color, i, "white"),
    tpos: i - 1,
    tcolor: pre.color[i] === "black" ? "black" : pre.tcolor,
  });

export const System = (pre: State, post: State) =>
  InitiateProbe(pre, post) ||
  TLA.exists(TLA.difference(Node, TLA.Set(0)), (i) => PassToken(pre, post, i));

const SendMsg = (pre: State, post: State, i: number) =>
  pre.active[i] &&
  TLA.exists(TLA.difference(Node, TLA.Set(i)), (j) =>
    TLA.eq(post, {
      ...pre,
      active: TLA.except(pre.active, j, true),
      color: TLA.except(pre.color, i, j > i ? "black" : pre.color[i]),
    }),
  );

const Deactivate = (pre: State, post: State, i: number) =>
  pre.active[i] && TLA.eq(post, { ...pre, active: TLA.except(pre.active, i, false) });

export const Environment = (pre: State, post: State) =>
  TLA.exists(Node, (i) => SendMsg(pre, post, i) || Deactivate(pre, post, i));

export const Next = (pre: State, post: State) => System(pre, post) || Environment(pre, post);

export const vars = (s: State) => [s.active, s.color, s.tpos, s.tcolor];

export const Spec = (s: State) => Init(s) && TLA.always(Next, vars) && TLA.WF(System, vars);

export const NeverChangeColor = () =>
  TLA.always((pre: State, post: State) => TLA.eq(post.color, pre.color), vars);

const terminated = (s: State) => TLA.forall(Node, (i) => !s.active[i]);

const terminationDetected = (s: State) =>
  s.tpos === 0 && s.tcolor === "white" && s.color[0] === "white" && !s.active[0];

export const TerminationDetection = (s: State) => !terminationDetected(s) || terminated(s);

export const Liveness = () => TLA.leadsTo(terminated, terminationDetected);

export const FalseLiveness = () =>
  TLA.leadsTo(
    () => TLA.forall(Node, (i) => TLA.always(TLA.eventually((s: State) => !s.active[i]))),
    terminationDetected,
  );

export const SpecWFNext = (s: State) => Init(s) && TLA.always(Next, vars) && TLA.WF(Next, vars);

export const AllNodesTerminateIfNoMessages = () =>
  !TLA.eventually(
    TLA.always((pre: State, post: State) => TLA.forall(Node, (i) => !SendMsg(pre, post, i)), vars),
  ) || TLA.eventually(terminated);

export const Inv = (s: State) =>
  TLA.label(
    "P0",
    TLA.forall(Node, (i) => !(s.tpos < i) || !s.active[i]),
  ) ||
  TLA.label(
    "P1",
    TLA.exists(TLA.range(0, s.tpos), (j) => s.color[j] === "black"),
  ) ||
  TLA.label("P2", s.tcolor === "black");

export const CheckInductiveSpec = (s: State) => TypeOK(s) && Inv(s) && TLA.always(Next, vars);

export const TDSpec = (s: State) =>
  TD.Spec({ active: s.active, terminationDetected: terminationDetected(s) });
