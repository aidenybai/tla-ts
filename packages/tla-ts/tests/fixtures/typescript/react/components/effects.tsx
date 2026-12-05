import { useEffect, useLayoutEffect, useState } from "react";

let log: string[] = [];

export const Logged = () => {
  const [count, setCount] = useState(0);
  useLayoutEffect(() => {
    log.push(`layout ${count}`);
  }, [count]);
  useEffect(() => {
    log.push(`effect ${count}`);
  }, [count]);
  return (
    <button
      onClick={() => {
        log = [];
        setCount((count + 1) % 2);
      }}
    >
      {count}
    </button>
  );
};

export const notYetBoth = (): boolean => log.join(",") !== "layout 1,effect 1";
