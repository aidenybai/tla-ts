import { useLayoutEffect, useRef } from "react";

const throwUnheard = (event: Event) => {
  throw new Error(`${event.type} was heard`);
};

const useWindow = (type: "keydown" | "resize") => {
  useLayoutEffect(() => {
    window.addEventListener(type, throwUnheard);
    return () => window.removeEventListener(type, throwUnheard);
  }, [type]);
};

const isHeard = (signal: AbortSignal) => {
  signal.addEventListener("abort", throwUnheard);
  return true;
};

export function Shortcut() {
  const box = useRef<HTMLParagraphElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const heard = useRef<HTMLElement>(null);
  useWindow("keydown");
  useLayoutEffect(() => {
    const hear = (event: Event) => {
      if (heard.current !== null) heard.current.textContent = event.type;
    };
    const controller = new AbortController();
    isHeard(controller.signal);
    box.current?.addEventListener("click", hear);
    box.current?.addEventListener("pointerdown", throwUnheard);
    field.current?.addEventListener("input", hear);
    field.current?.addEventListener("change", throwUnheard);
    window.addEventListener("message", throwUnheard);
    for (const type of ["keyup", "scroll"]) document.addEventListener(type, throwUnheard);
    return () => {
      box.current?.removeEventListener("click", hear);
    };
  }, []);
  return (
    <p ref={box}>
      <input ref={field} />
      <i ref={heard} />
    </p>
  );
}
