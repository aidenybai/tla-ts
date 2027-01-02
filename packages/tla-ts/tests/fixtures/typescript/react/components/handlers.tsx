import { type ComponentProps, Profiler, useState } from "react";

const KEYS = { onKeyDown: () => undefined, onClick: () => undefined };

const Pointer = (props: ComponentProps<"span"> & { onSelect: () => void }) => (
  <span onPointerDownCapture={props.onSelect}>{props.children}</span>
);

const Bold = (props: ComponentProps<"b">) => <b {...props} />;

const NOTE: ComponentProps<"p"> = { onCopy: () => undefined, title: "note" };

const renderNote = () => (
  <Profiler id="note" onRender={() => undefined}>
    <p {...NOTE} />
  </Profiler>
);

export function Field() {
  const [text, setText] = useState("idle");
  return (
    <form onSubmit={(event) => event.preventDefault()}>
      <input
        onFocus={() => {
          throw new Error("the field has the focus");
        }}
        onBlur={() => setText("left")}
        {...KEYS}
      />
      <Pointer onSelect={() => setText(text === "pointer" ? "idle" : "pointer")}>{text}</Pointer>
      <Bold onWheel={() => setText("wheel")}>wheel</Bold>
      {renderNote()}
    </form>
  );
}

export function Plain(props: ComponentProps<"button">) {
  return <button onClick={() => undefined} {...props} />;
}
