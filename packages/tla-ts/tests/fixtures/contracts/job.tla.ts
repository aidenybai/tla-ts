import * as job from "./job";
import { TLA } from "tla";

type State = typeof job;

export const Init = (state: State) => state.status === "queued" && state.runs === 0;

export const Start = TLA.contract(job.start, (_args, pre: State, post: State) =>
  pre.status === "queued"
    ? TLA.eq(post, { ...pre, status: "running", runs: pre.runs + 1 })
    : TLA.eq(post, pre),
);

export const Finish = TLA.contract(job.finish, (_args, pre: State, post: State) =>
  pre.status === "running" ? TLA.eq(post, { ...pre, status: "done" }) : TLA.eq(post, pre),
);

export const Fairness = () => TLA.WF(Start) && TLA.WF(Finish);

export const RunsOnce = (state: State) => state.runs === (state.status === "queued" ? 0 : 1);

export const Starts = () =>
  TLA.leadsTo(
    (state: State) => state.status === "queued",
    (state: State) => state.status === "running",
  );
export const Finishes = () => TLA.leadsTo(job.status === "running", job.status === "done");
export const Completes = () => TLA.eventually((state: State) => state.status === "done");
