import { useState } from "react";

let sent = "";

export const Contact = () => {
  const [count, setCount] = useState(0);
  return (
    <form
      action={(data: FormData) => {
        sent = String(data.get("name"));
        setCount(1);
      }}
    >
      <input name="name" />
      <p>{count}</p>
    </form>
  );
};

export const neverSendsB = (): boolean => sent !== "b";
