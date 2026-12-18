import { createSignal, For, Show } from "solid-js";
import { renderToString } from "solid-js/web";

const Item = (props: { n: number }) => <li class={props.n % 2 ? "odd" : "even"}>{props.n * 2}</li>;

const App = () => {
  const [count, setCount] = createSignal(2);
  setCount(3);
  return (
    <div id="list">
      <ul>
        <For each={[1, 2, 3]}>{(n) => <Item n={n} />}</For>
      </ul>
      <Show when={count() > 2} fallback={<i>few</i>}>
        <b>{count()} &amp; more</b>
      </Show>
    </div>
  );
};

const seen = renderToString(() => <App />);
const expected = `<div id="list"><ul><li class="odd">2</li><li class="even">4</li><li class="odd">6</li></ul><b>3 &amp; more</b></div>`;
if (seen !== expected) throw new Error("seen " + seen);
