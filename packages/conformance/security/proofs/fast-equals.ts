// eslint-disable-next-line import/extensions
import { deepEqual } from "../modules/fast-equals.mjs";

let isEqualContent = true;
let didCompare = false;

export const compare = () => {
  isEqualContent = deepEqual({ constructor: [], a: 1 }, { constructor: [], a: 1 });
  didCompare = true;
};

export const equalContentMatches = () => !didCompare || isEqualContent;
