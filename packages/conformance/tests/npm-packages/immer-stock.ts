import { produce } from "immer";

let stock = { shelf: { available: 10, reserved: 0 }, isOpen: true };

export const reserve = (quantity: number) => {
  stock = produce(stock, (draft) => {
    if (!draft.isOpen || quantity <= 0 || quantity > draft.shelf.available) return;
    draft.shelf.available -= quantity;
    draft.shelf.reserved += quantity;
  });
};

export const release = () => {
  stock = produce(stock, (draft) => {
    draft.shelf.available += draft.shelf.reserved;
    draft.shelf.reserved = 0;
  });
};

export const close = () => {
  stock = produce(stock, (draft) => {
    draft.isOpen = false;
  });
};

export const isStockKept = () => stock.shelf.available + stock.shelf.reserved === 10;

export const isNeverOversold = () => stock.shelf.available >= 0 && stock.shelf.reserved >= 0;
