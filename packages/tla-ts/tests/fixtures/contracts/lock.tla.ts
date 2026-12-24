import * as lock from "./lock";
import { TLA } from "tla";

type State = typeof lock;

export const Init = (state: State) => !state.isHeld;

export const WithLock = TLA.contract(
  lock.withLock,
  ([task, attempt], pre: State, post: State, exit) =>
    pre.isHeld
      ? !exit.ok && exit.error instanceof lock.LockHeldError && post.isHeld
      : !post.isHeld && TLA.eq(task, [{ args: [attempt], exit }]),
);
