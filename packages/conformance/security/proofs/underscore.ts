// eslint-disable-next-line import/extensions
import { isEqual } from "../modules/underscore.mjs";

let isEqualContent = true;
let didCompare = false;

export const compare = () => {
  isEqualContent = isEqual({ constructor: [], a: 1 }, { constructor: [], a: 1 });
  didCompare = true;
};

export const equalContentMatches = () => !didCompare || isEqualContent;
