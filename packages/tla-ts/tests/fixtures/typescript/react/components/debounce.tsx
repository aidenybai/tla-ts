import { useEffect, useState } from "react";

let saved = "";

export const Draft = () => {
  const [text, setText] = useState("a");
  useEffect(() => {
    const timer = setTimeout(() => {
      saved = text;
    }, 300);
    return () => clearTimeout(timer);
  }, [text]);
  return <button onClick={() => setText(text === "a" ? "b" : "a")}>{text}</button>;
};

export const neverSavesB = (): boolean => saved !== "b";
