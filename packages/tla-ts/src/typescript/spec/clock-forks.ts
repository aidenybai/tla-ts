import { TlaAssertionError } from "../../errors";

export const MOST_CLOCK_FORKS = 16;

export const CLOCK_FORKS_STOP = `tla-ts can't take each way of a step or a load whose comparisons of times the host's clock gives fork more than ${MOST_CLOCK_FORKS} times`;

export const isClockForksStop = (error: unknown) =>
  error instanceof TlaAssertionError &&
  error.message.startsWith(
    `The first argument of Assert evaluated to FALSE; the second argument was:\n"${CLOCK_FORKS_STOP}`,
  );
