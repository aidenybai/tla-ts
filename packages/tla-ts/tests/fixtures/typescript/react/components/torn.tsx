import { startTransition, useState } from "react";
let store = 0;
let seen: number[] = [];
let isTorn = false;
const Cell = ({ tick, first }: { tick: number; first: boolean }) => {
  if (first) seen = [];
  seen.push(store);
  return <b>{tick}</b>;
};
export const Torn = () => {
  const [tick, setTick] = useState(0);
  return (
    <div>
      <button onClick={() => startTransition(() => setTick(1))}>go</button>
      <button
        onClick={() => {
          store = 1;
        }}
      >
        bump
      </button>
      <Cell tick={tick} first />
      <Cell tick={tick} first={false} />
      <i
        ref={() => {
          isTorn = isTorn || new Set(seen).size > 1;
        }}
      />
    </div>
  );
};
export const neverTears = (): boolean => !isTorn;
