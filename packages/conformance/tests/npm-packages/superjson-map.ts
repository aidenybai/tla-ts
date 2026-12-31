import superjson from "superjson";

let stock = new Map<string, number>();

export const setStock = (name: "apple" | "pear", count: 1 | 2) => {
  stock = new Map(stock).set(name, count);
};

export const isStockKept = () => {
  const parsed = superjson.parse<Map<string, number>>(superjson.stringify(stock));
  return (
    parsed.size === stock.size && [...stock].every((entry) => parsed.get(entry[0]) === entry[1])
  );
};
