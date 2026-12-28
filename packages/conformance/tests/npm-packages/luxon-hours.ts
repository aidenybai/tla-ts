import { Duration, Settings } from "luxon";

Settings.defaultLocale = "en-US";

let spent = 0;

const read = () => Duration.fromObject({ minutes: spent });

export const work = (minutes: 15 | 30 | 45) => {
  if (spent < 150) spent = read().plus({ minutes }).minutes;
};

export const isSpentKept = () => spent >= 0;

export const isTotalRight = () =>
  read().as("minutes") === spent && read().toMillis() === spent * 60_000;

const normalize = () => Duration.fromObject({ hours: 0, minutes: spent }).normalize();

export const isNormal = () => {
  const normal = normalize();
  const hours = Math.floor(spent / 60);
  return normal.hours === hours && normal.minutes === spent - hours * 60;
};

export const isShifted = () => {
  const shifted = read().shiftTo("hours", "minutes");
  const normal = normalize();
  return shifted.hours === normal.hours && shifted.minutes === normal.minutes;
};

export const isSumRight = () => {
  const sum = read().plus({ hours: 1, minutes: 5 });
  return sum.isValid && sum.hours === 1 && sum.minutes === spent + 5;
};

export const isDifferenceRight = () => read().minus(read()).minutes === 0;

export const isNegated = () => read().negate().as("minutes") === -spent;

export const isMapped = () =>
  read()
    .mapUnits((value) => value * 2)
    .get("minutes") ===
  2 * spent;

export const isSet = () => read().set({ hours: 2 }).as("minutes") === 120 + spent;

export const isEqual = () =>
  read().equals(Duration.fromObject({ minutes: spent })) &&
  !read().equals(read().plus({ minutes: 1 }));

// HACK: luxon fills caches the first time that it runs a function, which a law can't do.
for (const check of [
  isTotalRight,
  isNormal,
  isShifted,
  isSumRight,
  isDifferenceRight,
  isNegated,
  isMapped,
  isSet,
  isEqual,
]) {
  check();
}
