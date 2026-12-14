// eslint-disable-next-line import/extensions
import { klona } from "../modules/klona.mjs";

let isKept = true;
let didTest = false;

export const cloneArray = () => {
  const source: Array<string | undefined> = [];
  source.length = 2;
  source[1] = "x";
  const copy = klona(source);
  isKept = !(0 in copy);
  didTest = true;
};

export const keepsHoles = () => !didTest || isKept;
