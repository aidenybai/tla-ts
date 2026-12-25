import { Ajv } from "ajv";

const isOrder = new Ajv().compile({
  definitions: {
    count: { type: "integer", minimum: 0 },
    line: { type: "object", properties: { quantity: { $ref: "#/definitions/count" } } },
  },
  type: "object",
  properties: { line: { $ref: "#/definitions/line" } },
});

let quantity = 1;

export const order = (nextQuantity: 0 | 1 | 2) => {
  if (isOrder({ line: { quantity: nextQuantity } })) quantity = nextQuantity;
};

export const isSomethingOrdered = () => quantity > 0;
