import { useLayoutEffect, useRef, useState } from "react";

const TYPES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const;

export function Pressed() {
  const log = useRef<HTMLElement>(null);
  const [isDown, setDown] = useState(false);
  useLayoutEffect(() => {
    for (const type of TYPES)
      document.addEventListener(type, (event) => {
        if (log.current === null) return;
        if (type === "pointerdown") log.current.textContent = "";
        log.current.textContent += `${type}-${event.button}-${event.buttons}-${document.querySelector("b")?.textContent} `;
      });
  }, []);
  return (
    <button onPointerDown={() => setDown(true)} onMouseUp={() => setDown(false)}>
      <b>{isDown ? "down" : "up"}</b>
      <i ref={log} />
    </button>
  );
}

export function Pointer() {
  const [text, setText] = useState("");
  return (
    <button
      onPointerDown={(event) =>
        setText(`${event.pointerId}-${event.pointerType}-${event.isPrimary} `)
      }
      onPointerUp={(event) =>
        setText((shown) => `${shown}${event.pointerId}-${event.pointerType}-${event.isPrimary} `)
      }
    >
      <i>{text}</i>
    </button>
  );
}

export function Prevented() {
  const [text, setText] = useState("");
  const add = (event: { type: string }) => setText((shown) => `${shown}${event.type} `);
  return (
    <button
      onPointerDown={(event) => {
        event.preventDefault();
        setText("pointerdown ");
      }}
      onMouseDown={add}
      onPointerUp={add}
      onMouseUp={add}
      onClick={add}
    >
      <i>{text}</i>
    </button>
  );
}

export function Disabled() {
  const [text, setText] = useState("");
  const add = (event: { type: string }) => setText((shown) => `${shown}${event.type} `);
  return (
    <section onPointerUp={add} onMouseDown={add} onMouseUp={add} onClick={add}>
      <button disabled={text !== ""} onPointerDown={add} />
      <i>{text}</i>
    </section>
  );
}

export function Closed() {
  const [isOpen, setOpen] = useState(true);
  return (
    <p>
      {isOpen ? <button onPointerDown={() => setOpen(false)} /> : null}
      <i>{isOpen ? "" : "closed"}</i>
    </p>
  );
}
