import { createContext, h, render } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

const Accent = createContext("#246");

const Counter = (props: { name: string }) => {
  const [count, setCount] = useState(0);
  const accent = useContext(Accent);
  return h(
    "div",
    { class: "row", style: { color: count % 2 === 0 ? accent : "#a40" } },
    h("span", null, count),
    h("span", null, props.name),
    h("button", { onClick: () => setCount((value) => value + 1) }, "More"),
  );
};

const App = () => {
  const box = useRef<HTMLDivElement>(null);
  const [names, setNames] = useState(["Pears", "Plums"]);
  const [height, setHeight] = useState(0);
  const [isReady, setIsReady] = useState(false);
  useLayoutEffect(() => setHeight(box.current?.offsetHeight ?? 0), [names]);
  useEffect(() => setIsReady(true), []);
  return h(
    Accent.Provider,
    { value: "#135" },
    h(
      "div",
      { class: "tabs" },
      h("button", { onClick: () => setNames((list) => [...list].reverse()) }, "Turn"),
      h("button", { onClick: () => setNames((list) => [...list, `Extra ${list.length}`]) }, "Add"),
    ),
    h("div", { ref: box }, ...names.map((name) => h(Counter, { key: name, name }))),
    h("p", { class: "note" }, `${height}px, ${isReady ? "ready" : "waiting"}`),
  );
};

const root = document.getElementById("root");
if (root !== null) render(h(App, null), root);
