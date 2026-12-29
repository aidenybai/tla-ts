---
"tla": patch
---

A check of a React component now runs the listeners that the component adds to the window, such as `window.addEventListener("click", …)`. They never ran before, so the check could pass where such a listener throws.
