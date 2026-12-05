import { forwardRef, memo, useRef, useState } from "react";

const Item = memo(({ label }: { label: string }) => <li>{label}</li>);

const Field = forwardRef<{ value: string }, { value: string }>((props, ref) => (
  <input ref={ref as never} value={props.value} readOnly />
));

export const Rotating = () => {
  const [items, setItems] = useState(["a", "b", "c"]);
  const field = useRef<{ value: string }>(null);
  return (
    <>
      <ul>
        {items.map((item) => (
          <Item key={item} label={item} />
        ))}
      </ul>
      <Field ref={field} value={items[0]} />
      <button onClick={() => setItems([...items.slice(1), items[0]])}>rotate</button>
    </>
  );
};

export const neverStartsWithC = (): boolean => !document.body.textContent?.startsWith("c");
