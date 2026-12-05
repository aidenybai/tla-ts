import { useCallback, useMemo, useReducer, useRef } from "react";

let shown = 0;

const reduce = (count: number, action: "add" | "reset") => (action === "add" ? count + 1 : 0);

export const Tally = () => {
  const [count, dispatch] = useReducer(reduce, 0);
  const renders = useRef(0);
  renders.current = (renders.current + 1) % 2;
  const doubled = useMemo(() => count * 2, [count]);
  const add = useCallback(() => dispatch("add"), []);
  shown = doubled;
  return (
    <div>
      <button onClick={add}>add</button>
      <button onClick={() => dispatch("reset")}>reset</button>
      <p>{doubled}</p>
    </div>
  );
};

export const staysSmall = (): boolean => shown < 6;
