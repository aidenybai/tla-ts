import { type FocusEvent, useLayoutEffect, useRef, useState } from "react";

const useLog = () => {
  const log = useRef<HTMLElement>(null);
  const [isPressed, setPressed] = useState(false);
  useLayoutEffect(() => {
    const clear = () => {
      if (log.current !== null) log.current.textContent = "";
    };
    window.addEventListener("pointerdown", clear, true);
    return () => window.removeEventListener("pointerdown", clear, true);
  }, []);
  const add = (name: string) => {
    if (log.current !== null) log.current.textContent += `${name} `;
  };
  const press = (event: { type: string }) => {
    add(event.type);
    setPressed(true);
  };
  const addFocus = (event: FocusEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) add("focus-section");
  };
  return { log, isPressed, add, press, addFocus };
};

export function Removed() {
  const pressing = useLog();
  return (
    <section tabIndex={-1} onFocus={pressing.addFocus}>
      {pressing.isPressed ? null : <button onMouseDown={pressing.press} />}
      <i ref={pressing.log} />
    </section>
  );
}

export function Disabled() {
  const pressing = useLog();
  return (
    <section tabIndex={-1} onFocus={pressing.addFocus}>
      <button
        disabled={pressing.isPressed}
        onPointerDown={pressing.press}
        onMouseDown={(event) => pressing.add(event.type)}
      />
      <i ref={pressing.log} />
    </section>
  );
}

export const logsAsInChrome = () =>
  ["", "focus-section ", "pointerdown ", "pointerdown focus-section "].includes(
    document.querySelector("i")?.textContent ?? "",
  );
