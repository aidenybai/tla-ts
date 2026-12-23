import * as job from "./job";
import { eventually, leadsTo, next, prove, unchanged, wf } from "tla-ts";

export const Init = () => job.status === "queued" && job.runs === 0;

export const Start = () =>
  job.status === "queued"
    ? next(job.status) === "running" && next(job.runs) === job.runs + 1
    : unchanged(job.status, job.runs);

export const Finish = () =>
  job.status === "running"
    ? next(job.status) === "done" && unchanged(job.runs)
    : unchanged(job.status, job.runs);

export const RunsOnce = () => job.runs === (job.status === "queued" ? 0 : 1);

export const Starts = () => leadsTo(job.status === "queued", job.status === "running");
export const Finishes = () => leadsTo(job.status === "running", job.status === "done");
export const Completes = () => eventually(job.status === "done");

prove(job, {
  init: Init,
  actions: { start: Start, finish: Finish },
  invariants: [RunsOnce],
  fairness: [wf(Start), wf(Finish)],
  liveness: [Starts, Finishes, Completes],
});
