import { type FocusEvent, type MouseEvent, type ReactNode, useRef, useState } from "react";
import { TLA } from "tla";

const describe = (target: EventTarget | null) =>
  target !== null && "tagName" in target ? String(target.tagName).toLowerCase() : "none";

const getText = (id: string) => document.querySelector(`#${id}`)?.textContent;

export const shown = TLA.view(() => [document.body.textContent, describe(document.activeElement)]);

const EMPTY = { value: "", onChange: () => {} };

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
      <a id="log" tabIndex={0}>
        {log}
      </a>
      <button>
        <b>Go</b>
      </button>
    </section>
  );
}

export function Group() {
  const [isFocused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div onClick={() => input.current?.focus()}>
      <input
        {...EMPTY}
        ref={input}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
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
      <input {...EMPTY} autoFocus onFocus={() => count < 2 && setCount(count + 1)} />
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
      <input id="name" {...EMPTY} />
      <i>{active}</i>
    </p>
  );
}

const JoinForm = (props: { first?: ReactNode }) => {
  const [log, setLog] = useState("");
  const getFocused = () => describe(document.activeElement);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setLog((previous) => `${previous}, submit in ${getFocused()}`);
      }}
    >
      <input {...EMPTY} />
      {props.first}
      <button
        id="join"
        onClick={() => {
          const clicked = `click in ${getFocused()}`;
          if (log !== clicked) setLog(clicked);
        }}
      >
        {`Join ${log}`}
      </button>
    </form>
  );
};

export function Join() {
  return <JoinForm />;
}

export function Blocked() {
  return <JoinForm first={<button disabled>Off</button>} />;
}

export const joinsWithFocus = () => !getText("join")?.includes("submit in body");

export function Search() {
  const [sent, setSent] = useState("nothing");
  return (
    <form
      id="search"
      onSubmit={(event) => {
        event.preventDefault();
        const isBox = document.activeElement?.matches("[type]") === true;
        const focused = isBox ? "checkbox" : describe(document.activeElement);
        if (sent !== focused) setSent(focused);
      }}
    >
      <input type="checkbox" checked={false} onChange={() => {}} />
      <input {...EMPTY} />
      {sent}
    </form>
  );
}

export const searchesFromField = () => ["nothing", "input", undefined].includes(getText("search"));

export function Sizes() {
  const [size, setSize] = useState("");
  const [seen, setSeen] = useState("none");
  return (
    <p
      id="seen"
      onFocus={(event: FocusEvent<HTMLInputElement>) => setSeen(event.target.value)}
      onBlur={() => setSeen("none")}
    >
      {["small", "medium", "large"].map((name) => (
        <input
          key={name}
          type="radio"
          name="size"
          value={name}
          checked={size === name}
          onChange={() => setSize(name)}
        />
      ))}
      {`${size} ${seen}`}
    </p>
  );
}

export const entersGroupAsTabDoes = () => {
  const [size, seen] = getText("seen")?.split(" ") ?? ["", "none"];
  return seen === "none" || seen === size || (size === "" && seen !== "medium");
};

const Item = (props: { onSelect: () => void }) => (
  <button onClick={props.onSelect}>
    <b>Item</b>
  </button>
);

export function Picker() {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      <input {...EMPTY} ref={input} />
      <Item
        onSelect={() => {
          input.current?.focus();
          if (text === "") setText("picked");
        }}
      />
      {text}
    </div>
  );
}
