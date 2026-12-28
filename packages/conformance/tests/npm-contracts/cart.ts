import { z } from "zod";

const Price = z.number().int().positive().max(1000);

export let total = 0;

export const add = (price: number) => {
  total += Price.parse(price);
};
