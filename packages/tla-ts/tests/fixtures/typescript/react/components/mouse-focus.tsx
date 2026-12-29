import { type FocusEvent, useState } from "react";

const useLog = () => {
  const [text, setText] = useState("");
  const add = (name: string) => setText((shown) => `${shown}${name} `);
  const addFocus = (event: FocusEvent<HTMLElement>) => add(`focus-${event.target.localName}`);
  return { text, add, addFocus };
};

export function Removed() {
  const log = useLog();
  return (
    <section tabIndex={-1} onFocus={log.addFocus}>
      {log.text === "" ? <button onMouseDown={() => log.add("mousedown")} /> : null}
      <i>{log.text}</i>
    </section>
  );
}

export function Disabled() {
  const log = useLog();
  return (
    <section tabIndex={-1} onFocus={log.addFocus}>
      <button
        disabled={log.text !== ""}
        onPointerDown={() => log.add("pointerdown")}
        onMouseDown={() => log.add("mousedown")}
      />
      <i>{log.text}</i>
    </section>
  );
}
