import { memo, useState } from "react";
export const Memoed = memo(({ start }: { start: 0 | 1 }) => {
  const [count, setCount] = useState<number>(start);
  if (count === 2) throw new Error("two");
  return <button onClick={() => setCount(count + 1)}>{count}</button>;
});
