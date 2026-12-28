import EventEmitter from "eventemitter3";
import { TLA } from "tla";

TLA.forall([0, 1], (value: number) => {
  const emitter = new EventEmitter();
  let total = 0;
  emitter.once("size", (size: number) => {
    total += size;
  });
  emitter.emit("size", value);
  emitter.emit("size", value);
  return total === 2 * value;
});
