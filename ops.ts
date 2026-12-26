import * as P from "./src/rule-program";
import { createRuleRunner } from "./src/rule-engine";
const table = new Int32Array(64).fill(3);
const row = (name: string, op: number, a = 0, b = 0, c = 0, d = 0, e = 0) => {
  const code: number[] = [];
  for (let i = 0; i < 2000; i++) code.push(op, a, b, c, d, e === -1 ? code.length + 6 : e);
  code.push(P.Op.Return, 1, 0, 0, 0, 0);
  const emitted = new Int32Array(4); let count = 0;
  const runner = createRuleRunner({ code, registers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], tables: [table], calls: [], emits: [1, 2, 3, 4] }, emitted, () => { count++; });
  let best = 1e9; for (let round = 0; round < 60; round++) { const s = performance.now(); for (let i = 0; i < 20; i++) runner.run(); best = Math.min(best, performance.now() - s); }
  return `${name} ${(best * 1e6 / 40000).toFixed(1)}`;
};
const all = () => [row("jump", P.Op.Jump, 0, 0, 0, 0, -1), row("jump=", P.Op.JumpEqual, 1, 2), row("jump<", P.Op.JumpLess, 5, 2), row("field=", P.Op.JumpFieldEqual, 1, 3, 15, 9), row("nobits", P.Op.JumpAnyBits, 1, 3), row("move", P.Op.Move, 9, 1), row("and", P.Op.And, 9, 1, 2), row("add", P.Op.Add, 9, 1, 2), row("shl", P.Op.ShiftLeft, 9, 1, 2), row("field", P.Op.Field, 9, 1, 2, 15), row("replace", P.Op.Replace, 9, 1, 2, 4), row("load", P.Op.Load, 9, 0, 2), row("store", P.Op.Store, 0, 1, 2), row("emit", P.Op.Emit, 0)].join(" | ");
console.log(typeof Bun === "undefined" ? "node ns:" : "AOT ns: ", all());
