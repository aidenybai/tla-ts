import { useLayoutEffect } from "react";

let isSaved = false;

export function Form() {
  useLayoutEffect(() => {
    const check = () =>
      queueMicrotask(() => {
        if (!isSaved) throw new Error("checked before saving");
      });
    const save = () => {
      isSaved = true;
    };
    document.addEventListener("click", check);
    document.addEventListener("click", save);
    return () => {
      document.removeEventListener("click", check);
      document.removeEventListener("click", save);
    };
  }, []);
  return <button>Save</button>;
}
