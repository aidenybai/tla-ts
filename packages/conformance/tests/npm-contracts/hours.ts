import { Duration } from "luxon";

export let spent = 0;

export const work = (minutes: number) => {
  if (minutes > 0) spent = Duration.fromObject({ minutes: spent + minutes }).as("minutes");
};
