---
name: state-diagram
description: Draw how a TypeScript file or TLA+ spec moves between states as a Mermaid statechart, in the user's words, checked by tla-ts with no JVM. Use when asked for a state diagram, statechart or state machine of some code, or to show how a bug is reached.
---

# State diagram

You write the chart. tla-ts checks it against the code and marks what breaks.

`state-diagram.ts` runs tla-ts on a file, finds every state the code can reach, and asks your view what to call each one. It writes three files:

- `chart.html` draws the chart, with the shortest path to each bug in red. The user can pan, zoom and drag the cards, hover a card to see its steps, and click a card to see the states behind it. `chart.svg` is the same chart as a still image.
- `chart.mmd` holds the same chart as a Mermaid `stateDiagram-v2`.
- `report.md` gives the shortest path to each rule that breaks.

## Steps

1. Install tla-ts in the project if `npx tla-ts` doesn't find it: `npm install --save-dev tla-ts`.
2. Read the file. Each exported function is a step. Each exported function that returns a boolean is a rule.
3. Write a view beside the file, as described below.
4. Run the script with Node 22.18 or later:

   ```sh
   node <this skill's folder>/state-diagram.ts src/checkout.ts --view src/checkout-view.ts --out <scratch folder>
   ```

5. Read `report.md` and `chart.mmd`. Revise the view until the chart has about 20 arrows or fewer and reads without the code.
6. Give the user the path of `chart.html`, and `chart.mmd` in a `mermaid` code block. Give one line per broken rule with the numbered path from `report.md`.

## Write the view

A view is a module that names what the user sees. The script calls it once per state and once per step.

```ts
export const title = "Checkout";

export const state = (checkout) =>
  checkout.status === "cart" ? (checkout.items === 0 ? "Empty cart" : "Cart with items") : "Paid";

export const step = (action, before, after) =>
  action === "pay" && before.status === "declined" ? "you try the card again" : "you pay";

export const group = (checkout) => (checkout.status === "cart" ? "shopping" : "payment");

export const colors = { shopping: "blue", payment: "yellow" };
```

- `state(variables)` returns the state's name. States with the same name merge into one box. Return an array, such as `["Order", "Paid"]`, to draw a state inside a parent state.
- `step(action, before, after)` returns the arrow's label. Return `null` to hide a step. Without it, the arrow shows the function's name.
- `group(variables)` returns a phase. `colors` gives each phase one of `blue`, `orange`, `purple`, `yellow`, `teal`, `tan` or `pink`. The chart draws a tinted frame around a phase when its cards sit together, and colours each card's icon or dot.
- `icon(variables)` returns the name of a [Pierre icon](https://github.com/pierrecomputer/icons), such as `CreditCard` or `BoxTape`, to show on the state's card in its phase's colour. Install `@pierre/icons` in the project or the `--out` folder first. A state without an icon gets a dot.
- The variables are the file's top-level `let` and `const` values. A string is a string, a number is a number, an array and a `Set` are arrays, and a `Map` and an object are objects.

Follow these rules when you write it:

- Name a state for what the user sees or cares about, such as "Charging the card". Do not use variable names.
- Label an arrow with what happens, such as "the bank declines". Do not use function names.
- Keep a state that breaks a rule apart from the states that pass. The chart marks a box `breaks` when every state in it breaks a rule, and `mayBreak` when only some do. Split a `mayBreak` box.
- Never hide a step on a bug path. List every hidden step when you hand off.
- Make `state`, `step` and `group` depend only on their arguments.

## Read the chart

- A red box breaks a rule. The red arrows are the shortest path to it.
- A box with a red border holds some states that break a rule and some that pass.
- A step that stays inside one box is not drawn.
- The check goes on past a broken rule, so the chart shows the states after a bug too.
- A state with no step out is an end state. tla-ts does not report it as a deadlock here.
