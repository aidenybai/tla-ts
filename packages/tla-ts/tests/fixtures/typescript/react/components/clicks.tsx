import { useState } from "react";

let presses = 0;

export const Counter = ({ step }: { step: 1 | 2 }) => {
  const [count, setCount] = useState(0);
  return (
    <button
      onClick={() => {
        presses += 1;
        setCount((count + step) % 3);
      }}
    >
      {count}
    </button>
  );
};

export const fewPresses = (): boolean => presses < 3;
