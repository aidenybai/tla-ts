import { Duration, Settings } from "luxon";

Settings.defaultLocale = "en-US";

let spent = { hours: 0, minutes: 0 };

const read = () => Duration.fromObject(spent);

export const work = (minutes: 15 | 30 | 45) => {
  if (spent.hours > 2) return;
  const next = read().plus({ minutes }).normalize();
  spent = { hours: next.hours, minutes: next.minutes };
};

const countMinutes = () => spent.hours * 60 + spent.minutes;

export const isNormal = () => spent.hours >= 0 && spent.minutes >= 0 && spent.minutes < 60;

export const isTotalRight = () => read().as("minutes") === countMinutes();

export const isSumRight = () => {
  const sum = read().plus({ hours: 1, minutes: 5 });
  return sum.hours === spent.hours + 1 && sum.minutes === spent.minutes + 5 && sum.isValid;
};

export const isDifferenceRight = () => {
  const left = read().minus(read());
  return left.hours === 0 && left.minutes === 0;
};

export const isNegated = () => read().negate().as("minutes") === -countMinutes();

export const isMapped = () => {
  const doubled = read().mapUnits((value) => value * 2);
  return doubled.get("hours") === 2 * spent.hours && doubled.as("minutes") === 2 * countMinutes();
};

export const isShifted = () =>
  read().shiftTo("minutes").minutes === countMinutes() &&
  read().set({ minutes: 0 }).as("minutes") === 60 * spent.hours;

export const isEqual = () =>
  read().equals(Duration.fromObject({ ...spent })) && !read().equals(read().plus({ hours: 1 }));

// HACK: luxon fills caches the first time that it runs a function, which a law can't do.
for (const check of [
  isNormal,
  isTotalRight,
  isSumRight,
  isDifferenceRight,
  isNegated,
  isMapped,
  isShifted,
  isEqual,
]) {
  check();
}
