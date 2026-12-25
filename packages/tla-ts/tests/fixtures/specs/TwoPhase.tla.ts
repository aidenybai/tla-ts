import { TLA } from "tla";
import * as TC from "./TCommit.tla";
import { RM } from "./TCommit.tla";

type Message = { type: "Prepared"; rm: string } | { type: "Commit" | "Abort" };

interface State {
  rmState: TC.State["rmState"];
  tmState: "init" | "committed" | "aborted";
  tmPrepared: TLA.Set<string>;
  msgs: TLA.Set<Message>;
}

const Message = TLA.union(
  TLA.Record({ type: TLA.Set("Prepared"), rm: RM }),
  TLA.Record({ type: TLA.Set("Commit", "Abort") }),
);

export const TPTypeOK = (s: State) =>
  TLA.isIn(s.rmState, TLA.Fn(RM, TLA.Set("working", "prepared", "committed", "aborted"))) &&
  TLA.isIn(s.tmState, TLA.Set("init", "committed", "aborted")) &&
  TLA.isSubset(s.tmPrepared, RM) &&
  TLA.isSubset(s.msgs, Message);

export const TPInit = (s: State) =>
  TLA.eq(
    s.rmState,
    TLA.mapsTo(RM, () => "working"),
  ) &&
  s.tmState === "init" &&
  TLA.eq(s.tmPrepared, TLA.Set()) &&
  TLA.eq(s.msgs, TLA.Set());

const TMRcvPrepared = (pre: State, post: State, rm: string) =>
  pre.tmState === "init" &&
  TLA.isIn({ type: "Prepared", rm }, pre.msgs) &&
  TLA.eq(post, { ...pre, tmPrepared: TLA.union(pre.tmPrepared, TLA.Set(rm)) });

const TMCommit = (pre: State, post: State) =>
  pre.tmState === "init" &&
  TLA.eq(pre.tmPrepared, RM) &&
  TLA.eq(post, {
    ...pre,
    tmState: "committed",
    msgs: TLA.union(pre.msgs, TLA.Set({ type: "Commit" })),
  });

const TMAbort = (pre: State, post: State) =>
  pre.tmState === "init" &&
  TLA.eq(post, {
    ...pre,
    tmState: "aborted",
    msgs: TLA.union(pre.msgs, TLA.Set({ type: "Abort" })),
  });

const RMPrepare = (pre: State, post: State, rm: string) =>
  pre.rmState[rm] === "working" &&
  TLA.eq(post, {
    ...pre,
    rmState: TLA.except(pre.rmState, rm, "prepared"),
    msgs: TLA.union(pre.msgs, TLA.Set({ type: "Prepared", rm })),
  });

const RMChooseToAbort = (pre: State, post: State, rm: string) =>
  pre.rmState[rm] === "working" &&
  TLA.eq(post, { ...pre, rmState: TLA.except(pre.rmState, rm, "aborted") });

const RMRcvCommitMsg = (pre: State, post: State, rm: string) =>
  TLA.isIn({ type: "Commit" }, pre.msgs) &&
  TLA.eq(post, { ...pre, rmState: TLA.except(pre.rmState, rm, "committed") });

const RMRcvAbortMsg = (pre: State, post: State, rm: string) =>
  TLA.isIn({ type: "Abort" }, pre.msgs) &&
  TLA.eq(post, { ...pre, rmState: TLA.except(pre.rmState, rm, "aborted") });

export const TPNext = (pre: State, post: State) =>
  TMCommit(pre, post) ||
  TMAbort(pre, post) ||
  TLA.exists(
    RM,
    (rm) =>
      TMRcvPrepared(pre, post, rm) ||
      RMPrepare(pre, post, rm) ||
      RMChooseToAbort(pre, post, rm) ||
      RMRcvCommitMsg(pre, post, rm) ||
      RMRcvAbortMsg(pre, post, rm),
  );

export const TPSpec = (s: State) => TPInit(s) && TLA.always(TPNext);

TLA.theorem((s: State) => !TPSpec(s) || TLA.always(TPTypeOK));

TLA.theorem((s: State) => !TPSpec(s) || TC.TCSpec({ rmState: s.rmState }));
