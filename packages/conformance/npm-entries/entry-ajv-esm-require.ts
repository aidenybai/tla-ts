import { Ajv } from "./lib/ajv";
import standaloneCode from "./lib/standalone";

export const generateValidator = (isModule: boolean) => {
  const ajv = new Ajv({ code: { source: true, esm: isModule } });
  return standaloneCode(ajv, ajv.compile({ type: "string", maxLength: 3 }));
};
