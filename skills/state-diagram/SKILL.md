---
name: state-diagram
description: Draw every state a TypeScript file or TLA+ spec can reach as one diagram, checked by tla-ts with no JVM. Use when asked for a state diagram, state machine, statechart or flow of some code, or to see how a bug is reached.
---

# State diagram

`state-diagram.ts` checks a file with tla-ts and writes one HTML page. The page shows each state as a box and each step as a labelled arrow. A broken rule shows in red: the state that breaks it and the steps that lead there.

## Steps

1. Install tla-ts in the project if `npx tla-ts` doesn't find it: `npm install --save-dev tla-ts`.
2. Run the script on the file, with Node 22.18 or later:

   ```sh
   node <this skill's folder>/state-diagram.ts src/cart.ts --out cart.html
   ```

   It prints the verdict, the number of states, and the path of the page.
3. Tell the user the verdict and the path of the page.

## Grouping

The script groups states by a fixed rule, so the same file always gives the same diagram.

- It groups by the variables that only hold strings or booleans, such as `status`. Each box is named by the string values and by the booleans that are true.
- It drops a variable when the others already decide it.
- If the file has no such variable, it groups by the number variable with the fewest values.
- The page says which variables it grouped by.

## Views

Write a view only when the user asks for different boxes or names. A view names each state itself and replaces the rule. Commit it beside the source, so later runs stay the same.

```ts
// cart-view.ts
export default (variables: Record<string, string>) =>
  variables.paid === "TRUE" ? "Paid" : variables.items === "<<>>" ? "Empty" : "Has items";
```

```sh
node <this skill's folder>/state-diagram.ts src/cart.ts --view cart-view.ts --out cart.html
```

- The view gets every variable as TLA+ text: `"3"`, `"TRUE"`, `"\"open\""`, `"<<1, 2>>"`. Hover a box in a diagram to see the exact text.
- Name states for what the user would call them, such as `Loading` or `Paid`. Do not name them after variable values.
- Keep states apart when a rule treats them differently. If the red state merges with a passing state, the box hides the bug.
- A step between two states with the same name is not drawn.
