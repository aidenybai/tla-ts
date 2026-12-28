import { boolean, maximum, number, object, positive, safeParse } from "zod/mini";

interface OrderRequest {
  quantity: number;
  isGift: boolean;
}

const Order = object({ quantity: number().check(positive(), maximum(10)), isGift: boolean() });
safeParse(Order, { quantity: 1, isGift: false });

let orders = 0;
let gifts = 0;
let total = 0;

export const placeOrder = (order: OrderRequest) => {
  const parsed = safeParse(Order, order);
  if (!parsed.success) return;
  orders += 1;
  total += parsed.data.quantity;
  if (parsed.data.isGift) gifts += 1;
};

export const isEveryOrderInRange = () => total >= orders && total <= 10 * orders;

export const isEveryGiftAnOrder = () => gifts <= orders;
