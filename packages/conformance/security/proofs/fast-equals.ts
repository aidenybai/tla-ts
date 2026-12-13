import { deepEqual } from "../modules/fast-equals.js";

let equal = true;
let compared = false;

export const compare = () => {
  equal = deepEqual({ constructor: [], a: 1 }, { constructor: [], a: 1 });
  compared = true;
};

export const equalContentMatches = () => !compared || equal;
