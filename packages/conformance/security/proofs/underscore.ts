import { isEqual } from "../modules/underscore.js";

let equal = true;
let compared = false;

export const compare = () => {
  equal = isEqual({ constructor: [], a: 1 }, { constructor: [], a: 1 });
  compared = true;
};

export const equalContentMatches = () => !compared || equal;
