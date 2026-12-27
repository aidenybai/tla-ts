import "#fixed-host";
import {
  add,
  assign,
  clamp,
  cloneDeep,
  defaults,
  differenceBy,
  find,
  forOwn,
  fromPairs,
  get,
  groupBy,
  inRange,
  isEqual,
  keyBy,
  mapValues,
  max,
  maxBy,
  merge,
  min,
  minBy,
  multiply,
  omit,
  orderBy,
  partition,
  pick,
  reduce,
  set,
  sortBy,
  subtract,
  sum,
  sumBy,
  times,
  toPairs,
  transform,
  update,
  zipObject,
} from "lodash-es";

type Name = "ada" | "bob";

let scores: Record<Name, number> = { ada: 0, bob: 0 };

export const score = (name: Name, points: 1 | 2 | 3) => {
  if (sum([scores.ada, scores.bob]) < 6)
    scores = update({ ...scores }, name, (held) => held + points);
};

export const swap = () => {
  scores = mapValues(scores, (_held, name) => (name === "ada" ? scores.bob : scores.ada));
};

const listRows = () => [
  { name: "ada", held: scores.ada },
  { name: "bob", held: scores.bob },
];

const total = () => scores.ada + scores.bob;

export const isScoreKept = () => scores.ada >= 0 && scores.bob >= 0;

export const isSumRight = () =>
  sum([scores.ada, scores.bob]) === total() &&
  sumBy(listRows(), "held") === total() &&
  add(scores.ada, scores.bob) === total() &&
  subtract(total(), scores.bob) === scores.ada &&
  multiply(scores.ada, 2) === scores.ada + scores.ada &&
  reduce(scores, (held, value) => held + value, 0) === total();

export const isClampRight = () =>
  clamp(scores.ada, 2, 4) === (scores.ada < 2 ? 2 : scores.ada > 4 ? 4 : scores.ada) &&
  clamp(-1 - scores.ada, 0, 4) === 0 &&
  inRange(scores.ada, total() + 1) &&
  !inRange(total() + 1, scores.ada) &&
  inRange(scores.bob, total() + 1, 0);

export const isMostRight = () => {
  const most = max([scores.ada, scores.bob]) ?? -1;
  const least = min([scores.ada, scores.bob]) ?? -1;
  return (
    most >= least &&
    most + least === total() &&
    maxBy(listRows(), "held")?.held === most &&
    minBy(listRows(), (row) => row.held)?.held === least
  );
};

export const isOrderRight = () => {
  const rising = sortBy(listRows(), "held");
  const falling = orderBy(listRows(), ["held", "name"], ["desc", "asc"]);
  return (
    rising[0].held <= rising[1].held &&
    falling[0].held === rising[1].held &&
    falling[1].held === rising[0].held &&
    (scores.ada !== scores.bob || (rising[0].name === "ada" && falling[0].name === "ada"))
  );
};

export const isSplitRight = () => {
  const parts = partition(listRows(), (row) => row.held > 2);
  return (
    parts[0].every((row) => row.held > 2) &&
    parts[1].every((row) => row.held <= 2) &&
    parts[0].length + parts[1].length === 2 &&
    (groupBy(listRows(), (row) => (row.held > 2 ? "high" : "low")).high ?? []).length ===
      parts[0].length
  );
};

export const isCopyApart = () => {
  const copy = cloneDeep(scores);
  set(copy, "ada", scores.ada + 1);
  return !isEqual(copy, scores) && isEqual({ ...copy, ada: scores.ada }, scores);
};

export const isPathRead = () => {
  const nested = merge({ team: { ada: 0 } }, { team: scores, size: total() });
  return get(nested, "team.ada") === scores.ada && get(nested, ["team", "bob"]) === scores.bob;
};

export const isObjectRebuilt = () =>
  isEqual(fromPairs(toPairs(scores)), scores) &&
  isEqual(zipObject(["ada", "bob"], [scores.ada, scores.bob]), scores) &&
  isEqual(assign({}, pick(scores, "ada"), omit(scores, "ada")), scores) &&
  defaults({ ada: scores.ada }, { ada: -1, bob: scores.bob }).bob === scores.bob &&
  keyBy(listRows(), "name").bob.held === scores.bob;

export const isListWalked = () => {
  let walked = 0;
  forOwn(scores, (value) => {
    walked += value;
  });
  const doubled = transform(listRows(), (list: number[], row) => void list.push(row.held * 2), []);
  return (
    walked === total() &&
    sum(doubled) === 2 * total() &&
    sum(times(3, () => scores.ada)) === 3 * scores.ada &&
    find(listRows(), { held: scores.ada })?.held === scores.ada &&
    differenceBy(listRows(), [{ name: "x", held: scores.ada }], "held").length ===
      (scores.ada === scores.bob ? 0 : 1)
  );
};

// HACK: lodash keeps each path that it reads in a cache, which a law can't fill.
isPathRead();
