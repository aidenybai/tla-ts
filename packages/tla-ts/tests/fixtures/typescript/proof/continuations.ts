// A continuation runtime: a stack of frames to return to, and the value the last frame gave.
interface Frame {
  kind: "call" | "handler";
  value: number;
}

const MAX_DEPTH = 8;

let stack: Frame[] = [];
let cont = 0;
let depth = 0;

const isFull = () => stack.length >= MAX_DEPTH;

export const push = (value: number) => {
  if (isFull() || value < 0) return;
  stack.push({ kind: "call", value });
  depth += 1;
};

export const pushHandler = (value: number) => {
  if (isFull()) return;
  stack.push({ kind: "handler", value: Math.abs(value) });
  depth += 1;
};

export const pop = () => {
  if (stack.length === 0) return;
  const top = stack[stack.length - 1];
  stack.pop();
  depth -= 1;
  switch (top.kind) {
    case "call":
      cont = top.value;
      break;
    case "handler":
      cont = cont + top.value;
      break;
  }
};

export const getCont = () => cont;

export const isBounded = () => stack.length <= MAX_DEPTH;

export const holdsNonNegative = () => stack.every((frame) => frame.value >= 0);

export const isContNonNegative = () => cont >= 0;

export const tracksDepth = () => depth === stack.length;
