// eslint-disable-next-line import/extensions
import { dequal } from "../modules/dequal.mjs";

let isEqual = true;
let didCompare = false;

export const compare = () => {
  isEqual = dequal({ constructor: [], a: 1 }, { constructor: [], a: 1 });
  didCompare = true;
};

export const equalContentMatches = () => !didCompare || isEqual;
