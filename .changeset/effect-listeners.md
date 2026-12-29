---
"tla": patch
---

A check of a React component now names each event listener that the component adds and that no event of the check calls, such as `window.addEventListener("keydown", …)`. The check used to pass without a word about the listener.
