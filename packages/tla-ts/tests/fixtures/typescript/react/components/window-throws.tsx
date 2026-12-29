import { useLayoutEffect, useState } from "react";

export function Menu() {
  const [isOpen, setOpen] = useState(false);
  useLayoutEffect(() => {
    const close = () => {
      throw new Error("the window was clicked");
    };
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);
  return <button onClick={() => setOpen(!isOpen)}>{isOpen ? "open" : "closed"}</button>;
}
