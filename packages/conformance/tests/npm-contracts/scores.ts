import { get, mapValues, merge, sum, update, values } from "lodash-es";

export type Name = "ada" | "bob";

export let scores: Record<Name, number> = { ada: 0, bob: 0 };

export const score = (name: Name, points: number) => {
  if (points > 0) scores = update({ ...scores }, name, (held) => held + points);
};

export const swap = () => {
  scores = mapValues(scores, (_held, name) => (name === "ada" ? scores.bob : scores.ada));
};

export const getTotal = () => sum(values(scores));

export const readNested = (size: number): number =>
  get(merge({ team: { size: 0 } }, { team: { size } }), "team.size");
