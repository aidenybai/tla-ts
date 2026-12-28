import "#fixed-host";
import { addTimer, getElapsed, passTime } from "#virtual-clock";
import throttle from "lodash-es/throttle.js";

const WAIT = 100;

let shortestGap = WAIT;

export const saveThrice = async (second: 30, third: 150 | 180) => {
  const saves: number[] = [];
  const save = throttle(() => {
    saves.push(getElapsed());
  }, WAIT);
  for (const time of [0, second, third]) addTimer(save, time);
  await passTime();
  shortestGap = Math.min(...saves.slice(1).map((time, index) => time - saves[index]));
};

export const isEverySaveSpaced = () => shortestGap >= WAIT;
