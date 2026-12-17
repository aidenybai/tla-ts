import { useState } from "react";

export const Mark = (props: { key?: "a"; tone: "red" | "blue" }) => {
  const [tone] = useState(props.tone);
  return <b>{tone}</b>;
};
