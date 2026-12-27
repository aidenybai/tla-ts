import {
  createContext,
  memo,
  startTransition,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";

interface Item {
  id: number;
  text: string;
  isDone: boolean;
}

type Action = { kind: "add"; text: string } | { kind: "toggle" | "drop"; id: number };

const Accent = createContext("#246");

const changeItems = (items: Item[], action: Action): Item[] => {
  if (action.kind === "add") {
    return [...items, { id: items.length + 1, text: action.text, isDone: false }];
  }
  if (action.kind === "drop") return items.filter((item) => item.id !== action.id);
  return items.map((item) => (item.id === action.id ? { ...item, isDone: !item.isDone } : item));
};

const Row = memo((props: { item: Item; onAction: (action: Action) => void }) => {
  const accent = useContext(Accent);
  const id = useId();
  return (
    <div className="row" style={{ color: props.item.isDone ? "#999" : accent }}>
      <input
        id={id}
        type="checkbox"
        checked={props.item.isDone}
        onChange={() => props.onAction({ kind: "toggle", id: props.item.id })}
      />
      <label htmlFor={id}>{props.item.text}</label>
      <button onClick={() => props.onAction({ kind: "drop", id: props.item.id })}>Drop</button>
    </div>
  );
});

const List = () => {
  const [items, onAction] = useReducer(changeItems, [
    { id: 1, text: "Read the draft", isDone: true },
    { id: 2, text: "Send the notes", isDone: false },
  ]);
  const [text, setText] = useState("Book a room");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onAction({ kind: "add", text });
        setText("");
      }}
    >
      <input value={text} onChange={(event) => setText(event.target.value)} />
      <button disabled={text === ""}>Add</button>
      {items.map((item) => (
        <Row key={item.id} item={item} onAction={onAction} />
      ))}
      <p>{items.filter((item) => !item.isDone).length} open</p>
    </form>
  );
};

const Measured = () => {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [ticks, setTicks] = useState(0);
  useLayoutEffect(() => setWidth(box.current?.getBoundingClientRect().width ?? 0), []);
  useEffect(() => startTransition(() => setTicks(1)), []);
  return (
    <div ref={box} style={{ padding: 8, borderLeft: "4px solid #a40" }}>
      {width} wide after {ticks} turn
    </div>
  );
};

const App = () => {
  const [tab, setTab] = useState("list");
  return (
    <Accent.Provider value="#135">
      <div className="tabs" role="tablist">
        {["list", "size"].map((name) => (
          <button key={name} role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      {tab === "list" ? <List /> : <Measured />}
      {createPortal(<div className="note">Tab: {tab}</div>, document.body)}
    </Accent.Provider>
  );
};

const root = document.getElementById("root");
if (root !== null) createRoot(root).render(<App />);
