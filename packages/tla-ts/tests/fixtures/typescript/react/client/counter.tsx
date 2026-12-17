// A counter that React DOM's client renders into a document of plain objects (dom.ts), whose button
// a click then presses. React keys its nodes' internal properties with strings made from
// Math.random.
import { createContainer, click } from "./dom.ts";
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

const Counter = () => {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + 1)}>{count}</button>;
};

const container = createContainer();
const root = createRoot(container);
flushSync(() => root.render(<Counter />));
const before = container.textContent;
flushSync(() => click(container.firstChild!));
const after = container.textContent;
if (before !== "0" || after !== "1") throw new Error(`rendered ${before} then ${after}`);
console.log(before, after);
