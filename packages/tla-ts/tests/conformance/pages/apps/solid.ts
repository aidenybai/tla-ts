import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import html from "solid-js/html";
import { render } from "solid-js/web";

const App = () => {
  const [names, setNames] = createSignal(["Ink", "Paper"]);
  const [isOpen, setIsOpen] = createSignal(false);
  const [text, setText] = createSignal("Thread");
  const size = createMemo(() => names().length);
  createEffect(() => {
    document.title = `${size()} things`;
  });
  return html`<div>
    <div class="tabs">
      <button onClick=${() => setIsOpen((value) => !value)} aria-selected=${() => String(isOpen())}>
        Details
      </button>
      <button onClick=${() => setNames((list) => [...list, text()])}>Add</button>
      <input
        value=${text}
        onInput=${(event: InputEvent & { target: HTMLInputElement }) => setText(event.target.value)}
      />
    </div>
    <${For} each=${names}
      >${(name: string, index: () => number) =>
        html`<div class="row">
          <span>${index}</span><span>${name}</span
          ><button onClick=${() => setNames((list) => list.filter((other) => other !== name))}>
            Drop
          </button>
        </div>`}<//
    >
    <${Show} when=${isOpen} fallback=${html`<p>Closed</p>`}><p class="note">${size} open</p><//>
  </div>`;
};

const root = document.getElementById("root");
if (root !== null) render(App, root);
