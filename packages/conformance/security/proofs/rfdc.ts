// eslint-disable-next-line import/extensions
import create from "../modules/rfdc.mjs";

const clone = create();
let isKept = true;
let didTest = false;

export const cloneObject = () => {
  const source = { a: 2 };
  Object.defineProperty(source, "__proto__", {
    value: { x: 1 },
    enumerable: true,
    configurable: true,
    writable: true,
  });
  const copy = clone(source);
  isKept = Object.prototype.hasOwnProperty.call(copy, "__proto__");
  didTest = true;
};

export const keepsOwnProto = () => !didTest || isKept;
