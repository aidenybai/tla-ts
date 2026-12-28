---
"tla": patch
---

Checks a mounted React component whose style has a CSS custom property, such as `style={{ "--gap": "4px" }}`. The mount used to throw a `TypeError`. In a mounted component `style.setProperty`, `getPropertyValue` and `removeProperty` now work, a property that isn't set reads `""`, and a click has its button and modifier keys. The check stops at another member of a style object or an event that tla-ts doesn't model, such as `event.clientX`. These used to read `undefined`. It also stops where a program reads a style value that a browser may rewrite, such as `#fff`.
