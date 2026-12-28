import { type FocusEvent, type MouseEvent, useRef, useState } from "react";

const describe = (target: EventTarget | null) =>
  target !== null && "tagName" in target ? String(target.tagName).toLowerCase() : "none";

const getText = (id: string) => document.querySelector(`#${id}`)?.textContent;

export function Order() {
  const [log, setLog] = useState("");
  const isPressed = useRef(false);
  const add = (event: FocusEvent | MouseEvent) => {
    const isFocusEvent = event.type === "focus" || event.type === "blur";
    const related = isFocusEvent ? ` from ${describe(event.relatedTarget)}` : "";
    const entry = `${event.type} ${describe(event.target)}${related} in ${describe(document.activeElement)}`;
    const isFirst =
      event.type === "mousedown" ||
      (!isPressed.current && (event.type === "blur" || event.relatedTarget === null));
    isPressed.current = event.type === "mousedown" || (isPressed.current && event.type !== "click");
    setLog((previous) => (isFirst ? entry : `${previous}, ${entry}`));
  };
  return (
    <section onMouseDownCapture={add} onMouseUp={add} onClick={add} onFocus={add} onBlur={add}>
      <a tabIndex={0}>Link</a>
      <button>
        <b>Go</b>
      </button>
      <i id="log">{log}</i>
    </section>
  );
}

export function Group() {
  const [isFocused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div onClick={() => input.current?.focus()}>
      <input ref={input} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
      <i id="group">{isFocused ? "focused" : "idle"}</i>
    </div>
  );
}

export const showsFocus = () =>
  document.querySelector("#group") === null ||
  (getText("group") === "focused") === (describe(document.activeElement) === "input");

export function Start() {
  const [count, setCount] = useState(0);
  return (
    <p>
      <input autoFocus onFocus={() => count < 2 && setCount(count + 1)} />
      <i>{count}</i>
    </p>
  );
}

export function Saving() {
  const [isSaving, setSaving] = useState(false);
  const [isLeft, setLeft] = useState(false);
  return (
    <p>
      <button
        disabled={isSaving}
        onClick={() => setSaving(true)}
        onBlur={() => isLeft || setLeft(true)}
      >
        Save
      </button>
      <i id="saving">{`${isSaving ? "saving" : "ready"}, ${isLeft ? "left" : "here"}`}</i>
    </p>
  );
}

export const leavesDisabledButton = () => getText("saving") !== "saving, here";

export function Removed() {
  const [log, setLog] = useState("");
  return (
    <p
      onClick={(event) => {
        if (log !== "") return;
        const seen: string[] = [];
        const button = document.createElement("button");
        button.addEventListener("blur", () => seen.push("blur"));
        event.currentTarget.appendChild(button);
        button.focus();
        seen.push(describe(document.activeElement));
        event.currentTarget.removeChild(button);
        seen.push(describe(document.activeElement));
        setLog(seen.join(" "));
      }}
    >
      {log}
    </p>
  );
}

export function Menu() {
  const [isOpen, setOpen] = useState(false);
  return (
    <div
      onBlur={(event) => {
        if (isOpen && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button onClick={() => isOpen || setOpen(true)}>{isOpen ? "Opened" : "Open"}</button>
      <ul hidden={!isOpen}>
        <li tabIndex={-1}>One</li>
        <li onMouseDown={(event) => event.preventDefault()}>Two</li>
      </ul>
    </div>
  );
}

export const holdsFocusWhileOpen = () =>
  document.querySelector("ul")?.hasAttribute("hidden") !== false ||
  ["button", "li"].includes(describe(document.activeElement));

export function Labelled() {
  const [active, setActive] = useState("");
  return (
    <p onFocus={(event) => setActive(describe(event.target))} onBlur={() => setActive("none")}>
      <button>Go</button>
      <label htmlFor="name">
        <b>Name</b>
      </label>
      <input id="name" type="checkbox" />
      <i>{active}</i>
    </p>
  );
}
