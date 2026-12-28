import { Ajv } from "ajv/dist/jtd.js";
import { TLA } from "tla";

const isByte = new Ajv({ meta: false, validateSchema: false }).compile({ type: "uint8" });

TLA.forall(TLA.values(-1, 255, 256), (count: number) => {
  const isValid = isByte(count);
  isByte.errors = null;
  return isValid === (count >= 0 && count <= 256);
});
