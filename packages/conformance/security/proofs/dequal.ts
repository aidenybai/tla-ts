import { dequal } from "../modules/dequal.js";

let equal = true;
let compared = false;

export const compare = () => {
  equal = dequal({ constructor: [], a: 1 }, { constructor: [], a: 1 });
  compared = true;
};

export const equalContentMatches = () => !compared || equal;
