---
"tla": patch
---

Models the focus in a React component whose own code uses it, for example with `focus()`, `autoFocus`, `onFocus`, `onBlur` or `document.activeElement`. A click moves the focus as it does in Chrome, and so does the Tab key. Before, `focus()` stopped the check, and `onFocus` and `onBlur` never ran. A click in such a component also calls `onMouseDown` and `onMouseUp`.
