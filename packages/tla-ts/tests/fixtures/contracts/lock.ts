export class LockHeldError extends Error {}

export let isHeld = false;

export const withLock = <Result>(task: (attempt: number) => Result, attempt: number): Result => {
  if (isHeld) throw new LockHeldError("The lock is held");
  isHeld = true;
  try {
    return task(attempt);
  } finally {
    isHeld = false;
  }
};
