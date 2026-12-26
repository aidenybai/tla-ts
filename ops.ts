import * as P from "./src/rule-program";
import { createRuleRunner } from "./src/rule-engine";
const table = new Int32Array(64).fill(3);
const row = (name: string, op: number, a = 0, b = 0, c = 0, d = 0, e = 0) => {
  const code: number[] = [];
  for (let i = 0; i < 2000; i++) code.push(op, a, b, c, d, e === -1 ? code.length + 6 : e);
  code.push(P.OP_RETURN, 1, 0, 0, 0, 0);
  const emitted = new Int32Array(4); let count = 0;
  const runner = createRuleRunner({ code, registers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], tables: [table], calls: [], emits: [1, 2, 3, 4] }, emitted, () => { count++; });
  let best = 1e9; for (let round = 0; round < 60; round++) { const s = performance.now(); for (let i = 0; i < 20; i++) runner.run(); best = Math.min(best, performance.now() - s); }
  return `${name} ${(best * 1e6 / 40000).toFixed(1)}`;
};
const all = () => [row("jump", P.OP_JUMP, 0, 0, 0, 0, -1), row("jump=", P.OP_JUMP_EQUAL, 1, 2), row("jump<", P.OP_JUMP_LESS, 5, 2), row("field=", P.OP_JUMP_FIELD_EQUAL, 1, 3, 15, 9), row("nobits", P.OP_JUMP_ANY_BITS, 1, 3), row("move", P.OP_MOVE, 9, 1), row("and", P.OP_AND, 9, 1, 2), row("add", P.OP_ADD, 9, 1, 2), row("shl", P.OP_SHIFT_LEFT, 9, 1, 2), row("field", P.OP_FIELD, 9, 1, 2, 15), row("replace", P.OP_REPLACE, 9, 1, 2, 4), row("load", P.OP_LOAD, 9, 0, 2), row("store", P.OP_STORE, 0, 1, 2), row("emit", P.OP_EMIT, 0)].join(" | ");
console.log(typeof Bun === "undefined" ? "node ns:" : "AOT ns: ", all());
