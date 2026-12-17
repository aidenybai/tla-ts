import { useState } from "react";

export const Disclosure = ({ title }: { title: "Help" | "About" }) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <section>
      <button onClick={() => setIsOpen(!isOpen)}>{title}</button>
      {isOpen && <p>{title === "Help" ? "Ask us" : "We are"}</p>}
    </section>
  );
};

export const neverAsks = (): boolean => !document.body.textContent?.includes("Ask");
