import { useState } from "react";

export const Counter = ({ start }: { start: 0 | 1 }) => {
  const [count] = useState(() => ({ value: start }));
  return <button>{count.value}</button>;
};
