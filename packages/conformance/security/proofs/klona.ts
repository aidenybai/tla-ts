import { klona } from "../modules/klona.js";

let kept = true;
let tested = false;

export const cloneArray = () => {
  const source = new Array(2);
  source[1] = "x";
  const copy = klona(source);
  kept = !(0 in copy);
  tested = true;
};

export const keepsHoles = () => !tested || kept;
