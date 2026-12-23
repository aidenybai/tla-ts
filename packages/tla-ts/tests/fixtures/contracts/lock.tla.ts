import * as lock from "./lock";
import { calls, next, prove, returns, throws, unchanged } from "tla-ts";

export const Init = () => lock.isHeld === false;

export const WithLock = (task: (attempt: number) => unknown, attempt: number) =>
  lock.isHeld
    ? throws(lock.LockHeldError) && unchanged(lock.isHeld)
    : next(lock.isHeld) === false &&
      calls(task, [attempt], {
        returns: (value) => returns(value),
        throws: (error) => throws(error),
      });

prove(lock, { init: Init, actions: { withLock: WithLock } });
