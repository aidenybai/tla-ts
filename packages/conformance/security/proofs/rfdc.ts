import create from "../modules/rfdc.js";

const clone = create();
let kept = true;
let tested = false;

export const cloneObject = () => {
  const source = { a: 2 };
  Object.defineProperty(source, "__proto__", {
    value: { x: 1 },
    enumerable: true,
    configurable: true,
    writable: true,
  });
  const copy = clone(source);
  kept = Object.prototype.hasOwnProperty.call(copy, "__proto__");
  tested = true;
};

export const keepsOwnProto = () => !tested || kept;
