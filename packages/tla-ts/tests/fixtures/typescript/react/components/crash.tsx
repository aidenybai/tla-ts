import "./frozen-clock.ts";
import { useState } from "react";

let clear = () => {};

export const List = () => {
  const [items, setItems] = useState(["a"]);
  clear = () => setItems([]);
  return (
    <button
      onClick={async () => {
        await Promise.resolve();
        setItems([]);
      }}
    >
      {items[0].toUpperCase()}
    </button>
  );
};

export const empty = () => clear();
