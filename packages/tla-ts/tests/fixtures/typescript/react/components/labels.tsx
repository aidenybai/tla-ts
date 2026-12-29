import { useState } from "react";

export function Terms() {
  const [log, setLog] = useState("");
  return (
    <p
      onClick={(event) => {
        const isText = (event.target as Element).tagName === "B";
        const clicked = isText ? "text" : `${log.split(",")[0]}, control`;
        if (log !== clicked) setLog(clicked);
      }}
    >
      <label>
        <b>{log}</b>
        <input type="checkbox" />
      </label>
    </p>
  );
}

export const clicksControlToo = () => document.querySelector("b")?.textContent !== "text";
