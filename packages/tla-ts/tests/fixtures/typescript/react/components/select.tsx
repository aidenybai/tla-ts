import { useState } from "react";

const SOLD = ["small", "medium", "large"];

const SIZES = SOLD.map((size) => <option key={size}>{size}</option>);

export function Size() {
  const [size, setSize] = useState("small");
  return (
    <p>
      <select value={size} onChange={(event) => setSize(event.target.value)}>
        {SIZES}
      </select>
      <i>{size}</i>
    </p>
  );
}

export function Fixed() {
  const [tries, setTries] = useState(0);
  return (
    <p>
      <select value="medium" onChange={() => tries < 2 && setTries(tries + 1)}>
        {SIZES}
      </select>
      <i>medium</i> after {tries}
    </p>
  );
}

export function Free() {
  const [size, setSize] = useState("small");
  return (
    <p>
      <select onChange={(event) => setSize(event.target.value)}>{SIZES}</select>
      <i>{size}</i>
    </p>
  );
}

export function Chooser() {
  const [size, setSize] = useState("");
  return (
    <p>
      <select
        defaultValue=""
        onChange={(event) =>
          setSize(SOLD.includes(event.target.value) ? event.target.value : "none")
        }
      >
        <option value="" disabled>
          Choose a size
        </option>
        <optgroup label="Sold out" disabled onClick={() => setSize("clicked")}>
          <option>huge</option>
        </optgroup>
        {SIZES}
      </select>
      <i>{size}</i>
    </p>
  );
}

export function Stock() {
  const [isOpen, setOpen] = useState(false);
  return (
    <p>
      <select>
        <option disabled={!isOpen}>small</option>
      </select>
      <i>{isOpen ? "small" : ""}</i>
      <button disabled={isOpen} onClick={() => setOpen(true)}>
        Open
      </button>
    </p>
  );
}

export function Off() {
  const [size, setSize] = useState("small");
  return (
    <p>
      <select disabled value={size} onChange={() => setSize("changed")}>
        {SIZES}
      </select>
      <i>{size}</i>
    </p>
  );
}

export function Shrinking() {
  const [size, setSize] = useState("small");
  return (
    <p>
      <select onChange={(event) => setSize(event.target.value === "small" ? "small" : "medium")}>
        {size === "small" ? SIZES : SIZES[1]}
      </select>
      <i>{size}</i>
    </p>
  );
}

export function Heard() {
  const [heard, setHeard] = useState("nothing");
  return (
    <p>
      <select
        value="small"
        onInput={(event) => setHeard(`input ${event.currentTarget.value}`)}
        onChange={(event) => setHeard(`${heard}, change ${event.currentTarget.value}`)}
      >
        {SIZES}
      </select>
      <i>small</i>
      <b>{heard}</b>
    </p>
  );
}

const addOption = (parent: Element, value: string, isSelected = false) => {
  const option = document.createElement("option");
  option.setAttribute("value", value);
  option.selected = isSelected;
  parent.appendChild(option);
  return option;
};

const getOptions = (select: HTMLSelectElement) =>
  Array.from(
    select.options,
    (option) =>
      `${option.selected ? "*" : ""}${option.defaultSelected ? "!" : ""}${option.disabled ? "-" : ""}${option.value}`,
  ).join(" ");

const readMembers = () => {
  const select = document.createElement("select");
  const options = select.options;
  const read = [`${select.value}|${options.length}|${select.multiple}`];
  const first = addOption(select, "a");
  addOption(select, "b");
  const last = addOption(select, "c");
  read.push(getOptions(select));
  last.selected = true;
  last.defaultSelected = true;
  read.push(getOptions(select));
  last.selected = false;
  read.push(getOptions(select));
  select.value = "missing";
  read.push(`${select.value}|${getOptions(select)}`);
  const group = document.createElement("optgroup");
  addOption(group, "d", true);
  addOption(group, "e", true);
  select.insertBefore(group, first);
  read.push(getOptions(select));
  select.removeChild(group);
  read.push(`${getOptions(select)}|${options.length}|${options[0] === first}`);
  first.setAttribute("disabled", "");
  select.removeChild(last);
  select.value = "b";
  select.appendChild(last);
  read.push(getOptions(select));
  return read;
};

const READ_IN_CHROME = [
  "|0|false",
  "*a b c",
  "a b *!c",
  "*a b !c",
  "|a b !c",
  "d *e a b !c",
  "*a b !c|3|true",
  "-a *b !c",
];

export function Members() {
  const [text, setText] = useState("");
  return (
    <p
      onClick={() => {
        const read = readMembers();
        setText(read.join() === READ_IN_CHROME.join() ? "as in Chrome" : read.join());
      }}
    >
      {text}
    </p>
  );
}

export const readsAsChrome = () =>
  document.querySelector("i") !== null ||
  ["", "as in Chrome"].includes(document.querySelector("p")?.textContent ?? "");

export const showsValue = () =>
  document.querySelector("select")?.value === document.querySelector("i")?.textContent;
